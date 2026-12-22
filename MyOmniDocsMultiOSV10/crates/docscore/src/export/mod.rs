//! Exporters: each writes the document model in one file format.

pub mod doc;
pub mod docx;
pub mod epub;
pub mod html;
pub mod hwp;
pub mod hwp_object;
pub mod hwp_ole;
pub mod hwp_table;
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
    let numbers = crate::pagex::heading_numbers(doc);
    for (index, p) in doc.paragraphs().into_iter().enumerate() {
        // (A paragraph given an outline level is in the contents like a heading.)
        let outline = (p.x.outline > 0).then_some(p.x.outline);
        if let Some(level) = p.heading_level().or(outline).filter(|l| *l <= levels) {
            let mut text = p.plain().trim().to_string();
            if let Some(number) = numbers.get(index).filter(|n| !n.is_empty() && !text.is_empty()) {
                text = format!("{number} {text}");
            }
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
    if label == AUTHORITIES {
        return authorities(doc);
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

/// The label of a table of contents block that is a table of authorities (the citations marked
/// with `ta:<category>:<citation>` fields, by category).
pub const AUTHORITIES: &str = ":authorities";

/// The categories of a table of authorities (1–7), in the document's language.
pub fn authority_category(doc: &Document, n: usize) -> String {
    const EN: [&str; 7] = ["Cases", "Statutes", "Other Authorities", "Rules", "Treatises", "Regulations", "Constitutional Provisions"];
    const KO: [&str; 7] = ["판례", "법령", "기타 근거", "규칙", "논문", "규정", "헌법 조항"];
    let names = if doc.meta.language.starts_with("ko") || (doc.meta.language.is_empty() && doc.plain_text().chars().any(|c| ('\u{AC00}'..='\u{D7A3}').contains(&c))) { KO } else { EN };
    names.get(n.wrapping_sub(1)).map(|s| s.to_string()).unwrap_or_else(|| format!("{n}"))
}

/// A citation field of a table of authorities: `ta:<category>:<citation>` → (category, citation).
pub fn authority_entry(field: &str) -> Option<(usize, String)> {
    let rest = field.strip_prefix("ta:")?;
    let (category, citation) = rest.split_once(':')?;
    let citation = citation.trim();
    (!citation.is_empty()).then(|| (category.trim().parse().unwrap_or(3), citation.to_string()))
}

/// The table of authorities: each category (level 1) with its citations (level 2), alphabetical.
pub fn authorities(doc: &Document) -> Vec<(u8, String, String)> {
    let mut found: std::collections::BTreeMap<usize, std::collections::BTreeMap<String, (String, String)>> = std::collections::BTreeMap::new();
    for (index, p) in doc.paragraphs().into_iter().enumerate() {
        for inline in &p.inlines {
            if let Inline::Field { field } = inline {
                if let Some((category, citation)) = authority_entry(field) {
                    found.entry(category).or_default().entry(citation.to_lowercase()).or_insert_with(|| (citation.clone(), heading_id(p, index)));
                }
            }
        }
    }
    let mut out = Vec::new();
    for (category, citations) in found {
        out.push((1, authority_category(doc, category), String::new()));
        for (citation, id) in citations.into_values() {
            out.push((2, citation, id));
        }
    }
    out
}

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

/// A paragraph with a drop cap as two: the letter, as high as its lines, and the rest of the text.
pub fn drop_cap(doc: &Document, p: &Paragraph) -> Option<(Paragraph, Paragraph)> {
    let Some(Inline::Text(first)) = p.inlines.first().filter(|_| p.drop_cap > 0) else { return None };
    let letter = first.text.chars().next()?;
    let base = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    let size = (base * f32::from(p.drop_cap.clamp(2, 10)) * 1.15 * 2.0).round() / 2.0;
    let mut one = Paragraph { style: "p".into(), space_before: Some(0.0), space_after: Some(0.0), keep_with_next: true, ..Default::default() };
    (one.x.line_rule, one.x.line_pt) = ("exact".into(), (size * 0.9).round());
    one.inlines = vec![Inline::Text(TextRun { text: letter.to_string(), marks: Marks { size, ..first.marks.clone() } })];
    let mut rest = Paragraph { drop_cap: 0, ..p.clone() };
    if let Some(Inline::Text(run)) = rest.inlines.first_mut() {
        run.text = run.text.chars().skip(1).collect();
        if run.text.is_empty() {
            rest.inlines.remove(0);
        }
    }
    Some((one, rest))
}

/// Counts list items so each item knows its number (per level; a non-list paragraph ends the list).
#[derive(Default, Clone)]
pub struct ListCounter {
    counts: Vec<u32>,
    formats: Vec<(bool, String)>,
}

impl ListCounter {
    /// Whether an item would start a list of its own at its level.
    pub fn fresh(&self, list: &ListInfo) -> bool {
        let level = usize::from(list.level);
        self.counts.get(level).is_none_or(|n| *n == 0) || self.formats[level] != (list.ordered, list.format.clone())
    }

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

    /// The marker of the item `next` just counted: with the numbers of the levels above where its text asks for them.
    pub fn marker(&self, list: &ListInfo) -> String {
        let level = usize::from(list.level);
        let n = self.counts.get(level).copied().unwrap_or(1);
        match crate::pagex::list_parts(&list.format) {
            (_, Some(text)) if list.ordered && self.formats.len() > level => crate::pagex::marker(text, level, &self.counts, |k| crate::pagex::list_parts(&self.formats[k].1).0),
            _ => crate::util::list_marker(&list.format, list.ordered, n),
        }
    }
}

/// A table formula as a field: `calc:<what it shows>|<number format>|<formula>` → the three.
pub fn calc_parts(field: &str) -> Option<(&str, &str, &str)> {
    let mut parts = field.strip_prefix("calc:")?.splitn(3, '|');
    Some((parts.next()?, parts.next()?, parts.next()?))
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
        _ if field.starts_with("calc:") => calc_parts(field).map(|(shown, ..)| shown.to_string()).unwrap_or_default(),
        _ if crate::fieldcode::is_code(field) => crate::fieldcode::split(field).map(|(_, r)| r.to_string()).unwrap_or_default(),
        _ if field.starts_with("cite:") => crate::citation::field_citation(doc, field),
        // A document variable.
        _ if field.starts_with("var:") => doc.meta.variables.iter().find(|v| v[0].eq_ignore_ascii_case(&field[4..])).map(|v| v[1].clone()).unwrap_or_default(),
        _ if crate::merge::is_merge_field(field) => crate::merge::field_label(field).unwrap_or_default(),
        _ => String::new(),
    }
}
