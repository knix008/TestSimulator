//! The editor's side of the model: the page edits HTML (one contenteditable for the body, one each
//! for the headers and footers, one for the notes), and these two functions turn a document into
//! that HTML and back. The markup is the one export/html.rs writes and import/html.rs reads, so
//! everything the model holds (styles, lists, tables, pictures, shapes, fields, notes, comments,
//! tracked changes) survives editing.

use crate::export::html::{self, Ctx};
use crate::model::{Block, Document, Note};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EditorParts {
    pub body: String,
    pub header: String,
    pub footer: String,
    pub first_header: String,
    pub first_footer: String,
    pub even_header: String,
    pub even_footer: String,
    /// `<div class="note" data-note-body="id" [data-endnote="1"]>…</div>` for every note.
    pub notes: String,
    /// The last section's own headers and footers, by name (the other sections' are on their breaks).
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub own: std::collections::BTreeMap<String, String>,
}

/// A section's setup with its own headers and footers read from the editor's markup.
pub fn with_own(mut page: crate::model::PageSetup) -> crate::model::PageSetup {
    let html = std::mem::take(&mut page.x.own_html);
    if !html.is_empty() {
        let mut own = page.x.own.take().unwrap_or_default();
        for (name, text) in &html {
            if let Some(slot) = own.slot(name) {
                *slot = Some(blocks_of(text));
            }
        }
        page.x.own = (!own.is_empty()).then_some(own);
    }
    page
}

fn part(doc: &Document, blocks: &[Block]) -> String {
    if blocks.is_empty() {
        return String::new();
    }
    html::blocks(&mut Ctx::notes(doc), blocks)
}

pub fn to_editor(doc: &Document) -> EditorParts {
    let numbered = crate::export::number_captions(doc);
    let doc = numbered.as_ref();
    let mut notes = String::new();
    for (list, endnote) in [(&doc.footnotes, false), (&doc.endnotes, true)] {
        for note in list {
            notes.push_str(&format!(
                "<div class=\"note\" data-note-body=\"{}\"{}>{}</div>",
                crate::util::html_escape(&note.id),
                if endnote { " data-endnote=\"1\"" } else { "" },
                html::blocks(&mut Ctx::notes(doc), &note.blocks)
            ));
        }
    }
    EditorParts {
        body: html::blocks(&mut Ctx::new(doc), &doc.blocks),
        header: part(doc, &doc.header),
        footer: part(doc, &doc.footer),
        first_header: part(doc, &doc.first_header),
        first_footer: part(doc, &doc.first_footer),
        even_header: part(doc, &doc.even_header),
        even_footer: part(doc, &doc.even_footer),
        notes,
        own: html::own_parts(doc, &doc.page),
    }
}

fn blocks_of(html: &str) -> Vec<Block> {
    if html.trim().is_empty() {
        return Vec::new();
    }
    crate::import::html::read(html).blocks
}

/// `base` gives everything the HTML does not hold (properties, page setup, look); its blocks,
/// headers, footers, notes and comments are replaced by what the editor has.
pub fn from_editor(mut base: Document, parts: &EditorParts) -> Document {
    let read = crate::import::html::read(&format!("{}{}", parts.body, parts.notes));
    let endnote_ids = endnote_ids(&parts.notes);
    let (endnotes, footnotes): (Vec<Note>, Vec<Note>) = read.footnotes.into_iter().partition(|n| endnote_ids.contains(&n.id));
    base.blocks = if read.blocks.is_empty() { vec![Block::para("p", "")] } else { read.blocks };
    crate::master::repair(&mut base.blocks);
    base.footnotes = footnotes;
    base.endnotes = endnotes;
    base.comments = read.comments;
    base.header = blocks_of(&parts.header);
    base.footer = blocks_of(&parts.footer);
    base.first_header = blocks_of(&parts.first_header);
    base.first_footer = blocks_of(&parts.first_footer);
    base.even_header = blocks_of(&parts.even_header);
    base.even_footer = blocks_of(&parts.even_footer);
    base.page.x.own = None;
    base.page.x.own_html = parts.own.clone();
    base.page = with_own(base.page);
    crate::ownstyles::settle_plain(&mut base);
    base
}

fn endnote_ids(notes: &str) -> Vec<String> {
    let fragment = scraper::Html::parse_fragment(notes);
    fragment
        .tree
        .nodes()
        .filter_map(|n| n.value().as_element())
        .filter(|e| e.attr("data-endnote").is_some())
        .filter_map(|e| e.attr("data-note-body").map(String::from))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_round_trip_keeps_the_document() {
        let html = r#"<h1>Title</h1><p>Text<sup class="fn-ref" data-note="1">1</sup> and <span data-comment="c1" data-comment-text="Look" data-comment-author="Kim">this</span>.</p>
<ul><li>one</li><li>two</li></ul><table data-borders="grid"><tr><td>a</td><td>b</td></tr></table>
<div data-note-body="1"><p>Note body.</p></div>"#;
        let mut doc = crate::from_html(html);
        doc.header = vec![Block::para("p", "Head")];
        doc.footer = vec![Block::para("p", "Foot")];
        doc.page.margin_left = 31.0;
        let parts = to_editor(&doc);
        assert!(parts.body.contains("<h1"), "{}", parts.body);
        assert!(parts.notes.contains("data-note-body=\"1\""));
        let back = from_editor(doc.clone(), &parts);
        assert_eq!(back.blocks, doc.blocks);
        assert_eq!(back.footnotes, doc.footnotes);
        assert_eq!(back.comments, doc.comments);
        assert_eq!(back.header, doc.header);
        assert_eq!(back.footer, doc.footer);
        assert_eq!(back.page.margin_left, 31.0);
    }

    #[test]
    fn endnotes_stay_endnotes() {
        let mut doc = crate::from_html(r#"<p>a<sup class="fn-ref" data-note="e1" data-endnote="1">i</sup></p>"#);
        doc.endnotes = vec![Note { id: "e1".into(), blocks: vec![Block::para("p", "End.")] }];
        let back = from_editor(doc.clone(), &to_editor(&doc));
        assert_eq!(back.endnotes.len(), 1);
        assert!(back.footnotes.is_empty());
    }

    #[test]
    fn paragraph_spacing_survives_many_edits() {
        let mut doc = Document::new();
        let mut p = crate::model::Paragraph { style: "p".into(), align: "justify".into(), line_height: Some(1.5), space_before: Some(6.0), space_after: Some(12.0), indent_left: 36.0, indent_first: 18.0, ..Default::default() };
        p.inlines.push(crate::model::Inline::Text(crate::model::TextRun { text: "Spaced".into(), ..Default::default() }));
        doc.blocks.push(Block::Paragraph(p));
        let mut back = doc.clone();
        for _ in 0..5 {
            back = from_editor(back.clone(), &to_editor(&back));
        }
        assert_eq!(back.blocks, doc.blocks);
    }

    #[test]
    fn an_empty_editor_still_has_a_paragraph() {
        let back = from_editor(Document::new(), &EditorParts::default());
        assert_eq!(back.blocks.len(), 1);
    }
}
