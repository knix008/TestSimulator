//! Exporters: each writes the document model in one file format.

pub mod docx;
pub mod epub;
pub mod html;
pub mod hwp;
pub mod hwpplan;
pub mod hwpx;
pub mod markdown;
pub mod odf_shapes;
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

/// The entries of a table of contents (no label) or of a table of figures (the captions with that
/// label): level, text, anchor id.
pub fn toc_entries(doc: &Document, levels: u8, label: &str) -> Vec<(u8, String, String)> {
    if label.is_empty() {
        return headings(doc, levels);
    }
    if label == INDEX {
        return index(doc);
    }
    if label == crate::citation::BIBLIOGRAPHY {
        return crate::citation::document_bibliography(doc).into_iter().map(|text| (1, text, String::new())).collect();
    }
    let mut out = Vec::new();
    for (index, p) in doc.paragraphs().into_iter().enumerate() {
        if p.caption_label() == Some(label) {
            let text = p.plain_with_numbers().trim().to_string();
            if !text.is_empty() {
                out.push((1, text, heading_id(p, index)));
            }
        }
    }
    out
}

/// The label of a table of contents block that is an index.
pub const INDEX: &str = ":index";

/// An index entry field: `xe:Main` or `xe:Main:Sub` → (main, sub).
pub fn index_entry(field: &str) -> Option<(String, String)> {
    let rest = field.strip_prefix("xe:")?;
    let mut parts = rest.splitn(2, ':');
    let main = parts.next().unwrap_or("").trim().to_string();
    let sub = parts.next().unwrap_or("").trim().to_string();
    (!main.is_empty()).then_some((main, sub))
}

/// The index: every marked entry once, in alphabetical order (level 1 the entry, level 2 its
/// subentries), each pointing at the first paragraph that marks it.
pub fn index(doc: &Document) -> Vec<(u8, String, String)> {
    let mut entries: std::collections::BTreeMap<(String, String), (String, String, String)> = std::collections::BTreeMap::new();
    for (index, p) in doc.paragraphs().into_iter().enumerate() {
        for (main, sub) in p.index_entries() {
            entries.entry((main.to_lowercase(), sub.to_lowercase())).or_insert_with(|| (main.clone(), sub.clone(), heading_id(p, index)));
        }
    }
    let mut out = Vec::new();
    let mut last_main = String::new();
    for (main, sub, id) in entries.into_values() {
        if sub.is_empty() {
            out.push((1, main.clone(), id));
        } else {
            if !main.eq_ignore_ascii_case(&last_main) && !out.iter().any(|(l, t, _): &(u8, String, String)| *l == 1 && t.eq_ignore_ascii_case(&main)) {
                out.push((1, main.clone(), id.clone()));
            }
            out.push((2, sub, id));
        }
        last_main = main;
    }
    out
}

/// The label of a caption number field: `seq:Figure` or `seq:Figure:3` → Figure.
pub fn seq_label(field: &str) -> Option<&str> {
    let rest = field.strip_prefix("seq:")?;
    let label = rest.split(':').next().unwrap_or("");
    (!label.is_empty()).then_some(label)
}

/// The number a caption field shows (set by number_captions).
pub fn seq_number(field: &str) -> String {
    field.strip_prefix("seq:").and_then(|rest| rest.split(':').nth(1)).unwrap_or("1").to_string()
}

/// The document with its caption numbers counted (each label on its own, in document order):
/// `seq:Figure` → `seq:Figure:1`, `seq:Figure:2`… Borrowed when it has none.
pub fn number_captions(doc: &Document) -> std::borrow::Cow<'_, Document> {
    if !doc.paragraphs().iter().any(|p| p.caption_label().is_some()) {
        return std::borrow::Cow::Borrowed(doc);
    }
    fn walk(blocks: &mut [Block], counts: &mut std::collections::HashMap<String, u32>) {
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    for inline in &mut p.inlines {
                        if let Inline::Field { field } = inline {
                            if let Some(label) = seq_label(field).map(String::from) {
                                let n = counts.entry(label.clone()).or_insert(0);
                                *n += 1;
                                *field = format!("seq:{label}:{n}");
                            }
                        }
                    }
                }
                Block::Table(table) => {
                    for row in &mut table.rows {
                        for cell in &mut row.cells {
                            walk(&mut cell.blocks, counts);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let mut doc = doc.clone();
    walk(&mut doc.blocks, &mut std::collections::HashMap::new());
    std::borrow::Cow::Owned(doc)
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
        _ if seq_label(field).is_some() => seq_number(field),
        _ if field.starts_with("cite:") => crate::citation::field_citation(doc, field),
        _ => String::new(),
    }
}
