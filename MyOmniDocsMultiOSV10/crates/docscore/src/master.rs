//! Master documents: a document that links sub-documents. A link is a pair of blocks in the body,
//! [`Block::SubDoc`] and [`Block::SubDocEnd`], with the linked file's text (as read last) between
//! them, so headings, contents, notes and page numbers run across the whole. The text between belongs
//! to the file: the editor keeps it from being changed, and reading the file again replaces it.
//!
//! - .odocx keeps the link and the text, so nothing is lost when the file cannot be found;
//! - .docx keeps the link only (`w:subDoc`), as other word processors do: `links_only`;
//! - .odt and .odm keep both (`text:section` with `text:section-source`);
//! - every other format gets the whole text without the links: `flattened`.

use crate::model::{Block, Document, Inline, PageSetup, SubDoc};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// A link of a master document.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    /// The index of its block.
    pub block: usize,
    pub href: String,
    pub collapsed: bool,
    /// 0: a link of this document; 1 and more: a link inside a linked document.
    pub depth: usize,
    /// How many blocks of text it holds.
    pub blocks: usize,
}

pub fn is_master(doc: &Document) -> bool {
    doc.blocks.iter().any(|b| matches!(b, Block::SubDoc(_)))
}

/// Every link, in order.
pub fn links(doc: &Document) -> Vec<Link> {
    let mut out: Vec<Link> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    for (index, block) in doc.blocks.iter().enumerate() {
        match block {
            Block::SubDoc(sub) => {
                open.push(out.len());
                out.push(Link { block: index, href: sub.href.clone(), collapsed: sub.collapsed, depth: open.len() - 1, blocks: 0 });
            }
            Block::SubDocEnd => {
                open.pop();
            }
            _ => {
                for &i in &open {
                    out[i].blocks += 1;
                }
            }
        }
    }
    out
}

/// The block after the end of the link that starts at `start` (the end of the list when its end is missing).
pub fn region_end(blocks: &[Block], start: usize) -> usize {
    let mut depth = 0;
    for (index, block) in blocks.iter().enumerate().skip(start) {
        match block {
            Block::SubDoc(_) => depth += 1,
            Block::SubDocEnd => {
                depth -= 1;
                if depth == 0 {
                    return index + 1;
                }
            }
            _ => {}
        }
    }
    blocks.len()
}

/// Links without an end and ends without a link (one of the two was deleted) are put right: a link
/// without its end holds nothing (the text after it is the document's own), an end alone goes.
pub fn repair(blocks: &mut Vec<Block>) {
    let mut open: Vec<usize> = Vec::new();
    let mut drop: Vec<usize> = Vec::new();
    for (index, block) in blocks.iter().enumerate() {
        match block {
            Block::SubDoc(_) => open.push(index),
            Block::SubDocEnd => {
                if open.pop().is_none() {
                    drop.push(index);
                }
            }
            _ => {}
        }
    }
    if open.is_empty() && drop.is_empty() {
        return;
    }
    let mut out = Vec::with_capacity(blocks.len() + open.len());
    for (index, block) in std::mem::take(blocks).into_iter().enumerate() {
        if drop.contains(&index) {
            continue;
        }
        out.push(block);
        if open.contains(&index) {
            out.push(Block::SubDocEnd);
        }
    }
    *blocks = out;
}

/// What these blocks refer to: note ids (footnotes, endnotes) and comment ids.
fn used(blocks: &[Block]) -> (HashSet<String>, HashSet<String>) {
    let mut notes = HashSet::new();
    let mut comments = HashSet::new();
    let mut copy = blocks.to_vec();
    crate::model::for_each_inline_mut(&mut copy, &mut |i| match i {
        Inline::Note { id, .. } => {
            notes.insert(id.clone());
        }
        Inline::Text(run) if !run.marks.comment.is_empty() => {
            comments.insert(run.marks.comment.clone());
        }
        _ => {}
    });
    (notes, comments)
}

/// The page setup of the text from `at` on: that of the next section break outside the links (the document's own at the end).
fn setup_after(doc: &Document, mut at: usize) -> &PageSetup {
    while at < doc.blocks.len() {
        match &doc.blocks[at] {
            Block::SectionBreak { page } => return page,
            Block::SubDoc(_) => {
                let end = region_end(&doc.blocks, at);
                // (The break a linked document with sections starts with closes the section before it.)
                if let Some(Block::SectionBreak { page }) = doc.blocks[at + 1..end].iter().find(|b| !matches!(b, Block::SubDoc(_))) {
                    return page;
                }
                at = end;
            }
            _ => at += 1,
        }
    }
    &doc.page
}

/// The document with the links only: the text of the linked files left out, with its notes and comments.
/// The break a linked document with sections starts with belongs to the text before it: it stays,
/// before the link, when that text's page setup is not the one of the text after the link.
pub fn links_only(doc: &Document) -> Document {
    let mut out = doc.clone();
    out.blocks = Vec::new();
    let mut gone: Vec<Block> = Vec::new();
    let mut at = 0;
    while at < doc.blocks.len() {
        if matches!(doc.blocks[at], Block::SubDoc(_)) {
            let end = region_end(&doc.blocks, at);
            if let Some(Block::SectionBreak { page }) = doc.blocks[at + 1..end].iter().find(|b| !matches!(b, Block::SubDoc(_))) {
                if page != setup_after(doc, end) && !matches!(out.blocks.last(), None | Some(Block::SectionBreak { .. })) {
                    out.blocks.push(Block::SectionBreak { page: page.clone() });
                }
            }
            out.blocks.push(doc.blocks[at].clone());
            out.blocks.push(Block::SubDocEnd);
            gone.extend(doc.blocks[at + 1..end].iter().cloned());
            at = end;
        } else {
            out.blocks.push(doc.blocks[at].clone());
            at += 1;
        }
    }
    let (notes, comments) = used(&gone);
    out.footnotes.retain(|n| !notes.contains(&n.id));
    out.endnotes.retain(|n| !notes.contains(&n.id));
    out.comments.retain(|c| !comments.contains(&c.id));
    out
}

/// The complete document without the links: the linked files' text is its own.
pub fn flattened(doc: &Document) -> std::borrow::Cow<'_, Document> {
    if !doc.blocks.iter().any(|b| matches!(b, Block::SubDoc(_) | Block::SubDocEnd)) {
        return std::borrow::Cow::Borrowed(doc);
    }
    let mut out = doc.clone();
    out.blocks.retain(|b| !matches!(b, Block::SubDoc(_) | Block::SubDocEnd));
    std::borrow::Cow::Owned(out)
}

/// Names the rest of the master document uses already: the linked document's own must differ.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Taken {
    pub notes: Vec<String>,
    pub comments: Vec<String>,
    pub bookmarks: Vec<String>,
    pub boxes: Vec<String>,
}

/// A name that is not in `taken` (which it joins): the name itself, or with a number.
fn free(name: &str, taken: &mut HashSet<String>) -> String {
    let mut out = name.to_string();
    let mut n = 2;
    while !taken.insert(out.clone()) {
        out = format!("{name}-{n}");
        n += 1;
    }
    out
}

/// A linked document made ready to stand in a master document: its notes, comments, bookmarks and
/// text boxes named apart from the master's, and when it has sections of its own, a break before
/// them (`page`: the master's page setup where it goes; None: nothing stands before it) and one
/// after them (`last`: nothing stands after it, so no break unless its last section has columns).
pub fn part(mut sub: Document, taken: &Taken, page: Option<&PageSetup>, last: bool) -> Document {
    repair(&mut sub.blocks);
    let set = |list: &[String]| list.iter().cloned().collect::<HashSet<String>>();
    let mut notes = set(&taken.notes);
    let mut comments = set(&taken.comments);
    let mut marks = set(&taken.bookmarks);
    let mut boxes = set(&taken.boxes);
    let mut note_names: HashMap<String, String> = HashMap::new();
    for note in sub.footnotes.iter_mut().chain(sub.endnotes.iter_mut()) {
        let name = free(&note.id, &mut notes);
        note_names.insert(note.id.clone(), name.clone());
        note.id = name;
    }
    let mut comment_names: HashMap<String, String> = HashMap::new();
    for comment in &mut sub.comments {
        let name = free(&comment.id, &mut comments);
        comment_names.insert(comment.id.clone(), name.clone());
        comment.id = name;
    }
    let mut mark_names: HashMap<String, String> = HashMap::new();
    fn bookmarks(blocks: &mut [Block], f: &mut dyn FnMut(&mut String)) {
        for block in blocks {
            match block {
                Block::Paragraph(p) if !p.bookmark.is_empty() => f(&mut p.bookmark),
                Block::Table(t) => t.rows.iter_mut().flat_map(|r| r.cells.iter_mut()).for_each(|c| bookmarks(&mut c.blocks, f)),
                _ => {}
            }
        }
    }
    bookmarks(&mut sub.blocks, &mut |name| {
        let new = free(name, &mut marks);
        mark_names.insert(name.clone(), new.clone());
        *name = new;
    });
    let mut box_names: HashMap<String, String> = HashMap::new();
    sub.for_each_inline_mut(&mut |i| {
        if let Inline::Shape(s) = i {
            if !s.name.is_empty() {
                let new = free(&s.name, &mut boxes);
                box_names.insert(s.name.clone(), new.clone());
                s.name = new;
            }
        }
    });
    sub.for_each_inline_mut(&mut |i| match i {
        Inline::Note { id, .. } => {
            if let Some(new) = note_names.get(id) {
                *id = new.clone();
            }
        }
        Inline::Text(run) => {
            if let Some(new) = comment_names.get(&run.marks.comment) {
                run.marks.comment = new.clone();
            }
            if let Some(new) = run.marks.link.strip_prefix('#').and_then(|l| mark_names.get(l)) {
                run.marks.link = format!("#{new}");
            }
        }
        Inline::Shape(s) => {
            if let Some(new) = box_names.get(&s.next) {
                s.next = new.clone();
            }
        }
        _ => {}
    });
    let sections = sub.blocks.iter().any(|b| matches!(b, Block::SectionBreak { .. })) || sub.page.columns > 1;
    if sections {
        if let Some(page) = page {
            sub.blocks.insert(0, Block::SectionBreak { page: page.clone() });
        }
        if !last || sub.page.columns > 1 {
            sub.blocks.push(Block::SectionBreak { page: sub.page.clone() });
        }
    }
    sub
}

// ───────────────────────── where a file is: links as the files write them

/// "chapters/one two.docx" → "chapters/one%20two.docx"; "C:/a b.docx" → "file:///C:/a%20b.docx".
pub fn href_to_uri(href: &str) -> String {
    let path = href.replace('\\', "/");
    let absolute = path.starts_with('/') || path.as_bytes().get(1) == Some(&b':');
    let mut out = String::new();
    if absolute {
        out.push_str(if path.starts_with("//") { "file:" } else if path.starts_with('/') { "file://" } else { "file:///" });
    }
    for byte in path.bytes() {
        match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' | b'(' | b')' | b'!' | b',' => out.push(byte as char),
            b':' if absolute => out.push(':'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// The other way: a link as a plain path with forward slashes.
pub fn uri_to_href(uri: &str) -> String {
    let rest = uri.strip_prefix("file:").unwrap_or(uri);
    let local = rest.len() != uri.len();
    let path = crate::util::percent_decode(rest).replace('\\', "/");
    if !local {
        return path;
    }
    match path.strip_prefix("///") {
        // "/C:/a" → "C:/a"; "/home/a" stays.
        Some(p) if p.as_bytes().get(1) == Some(&b':') => p.to_string(),
        Some(p) => format!("/{p}"),
        None => path,
    }
}

impl SubDoc {
    pub fn new(href: &str) -> SubDoc {
        SubDoc { href: href.to_string(), ..Default::default() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(doc: &Document) -> Vec<String> {
        doc.blocks.iter().map(|b| match b {
            Block::Paragraph(p) => p.plain(),
            Block::SubDoc(s) => format!("[{}", s.href),
            Block::SubDocEnd => "]".into(),
            Block::SectionBreak { .. } => "§".into(),
            _ => "?".into(),
        }).collect()
    }

    fn master() -> Document {
        let mut doc = crate::from_html(r#"<h1>Book</h1><p>Start<sup class="fn-ref" data-note="1">1</sup></p><div data-note-body="1"><p>Own note</p></div>"#);
        let sub = crate::from_html(r##"<h1 id="a">Part</h1><p>Text<sup class="fn-ref" data-note="1">1</sup> <a href="#a">see</a></p><div data-note-body="1"><p>Sub note</p></div>"##);
        let ready = part(sub, &Taken { notes: vec!["1".into()], bookmarks: vec!["a".into()], ..Default::default() }, Some(&doc.page), false);
        doc.blocks.push(Block::SubDoc(SubDoc::new("parts/one.docx")));
        doc.blocks.extend(ready.blocks);
        doc.blocks.push(Block::SubDocEnd);
        doc.blocks.push(Block::para("p", "End"));
        doc.footnotes.extend(ready.footnotes);
        doc
    }

    #[test]
    fn a_linked_document_keeps_its_notes_and_marks_apart() {
        let doc = master();
        assert_eq!(doc.footnotes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), ["1", "1-2"]);
        let Block::Paragraph(p) = &doc.blocks[4] else { panic!() };
        assert!(p.inlines.iter().any(|i| matches!(i, Inline::Note { id, .. } if id == "1-2")), "{p:?}");
        assert!(p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.link == "#a-2")), "{p:?}");
        assert_eq!(links(&doc), vec![Link { block: 2, href: "parts/one.docx".into(), collapsed: false, depth: 0, blocks: 2 }]);
    }

    #[test]
    fn links_only_and_flattened() {
        let doc = master();
        let links = links_only(&doc);
        assert_eq!(text(&links), ["Book", "Start", "[parts/one.docx", "]", "End"]);
        assert_eq!(links.footnotes.len(), 1);
        let flat = flattened(&doc);
        assert_eq!(text(&flat), ["Book", "Start", "Part", "Text see", "End"]);
        assert_eq!(flat.footnotes.len(), 2);
    }

    #[test]
    fn sections_of_a_linked_document_stay_its_own() {
        let mut sub = Document::new();
        sub.page.columns = 2;
        sub.blocks = vec![Block::para("p", "x")];
        let ready = part(sub, &Taken::default(), Some(&PageSetup::a4()), false);
        assert_eq!(text(&ready), ["§", "x", "§"]);
        let Block::SectionBreak { page } = &ready.blocks[0] else { panic!() };
        assert_eq!(page.columns, 1);
        let Block::SectionBreak { page } = &ready.blocks[2] else { panic!() };
        assert_eq!(page.columns, 2);
    }

    #[test]
    fn the_setup_before_a_linked_document_with_sections_stays_in_a_file_of_links() {
        let mut sub = Document::new();
        sub.page.columns = 2;
        sub.blocks = vec![Block::para("p", "x")];
        let wide = PageSetup { width: 297.0, height: 210.0, ..PageSetup::a4() };
        let ready = part(sub, &Taken::default(), Some(&wide), false);
        let mut doc = Document::new();
        doc.blocks = vec![Block::para("p", "before"), Block::SubDoc(SubDoc::new("one.docx"))];
        doc.blocks.extend(ready.blocks);
        doc.blocks.extend([Block::SubDocEnd, Block::para("p", "after")]);
        let links = links_only(&doc);
        assert_eq!(text(&links), ["before", "§", "[one.docx", "]", "after"]);
        assert!(matches!(&links.blocks[1], Block::SectionBreak { page } if page.width == 297.0));
        let back = crate::import("a.docx", &crate::export(&doc, "docx").unwrap()).unwrap();
        assert!(back.blocks.iter().any(|b| matches!(b, Block::SectionBreak { page } if (page.width - 297.0).abs() < 0.2)), "{:?}", back.blocks);
        // The same setup before and after the link: no break is needed.
        doc.page = wide;
        assert_eq!(text(&links_only(&doc)), ["before", "[one.docx", "]", "after"]);
    }

    #[test]
    fn broken_pairs_are_put_right() {
        let mut blocks = vec![Block::SubDocEnd, Block::para("p", "a"), Block::SubDoc(SubDoc::new("x")), Block::para("p", "b")];
        repair(&mut blocks);
        let doc = Document { blocks, ..Document::new() };
        assert_eq!(text(&doc), ["a", "[x", "]", "b"]);
    }

    #[test]
    fn links_as_addresses() {
        for (href, uri) in [("one two.docx", "one%20two.docx"), ("C:/a b/한.docx", "file:///C:/a%20b/%ED%95%9C.docx"), ("/home/a.odt", "file:///home/a.odt"), ("../x.odt", "../x.odt")] {
            assert_eq!(href_to_uri(href), uri);
            assert_eq!(uri_to_href(uri), href);
        }
        assert_eq!(uri_to_href("sub\\a.docx"), "sub/a.docx");
    }
}
