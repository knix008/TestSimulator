//! Headers and footers that begin in the middle of a section. The Hangul formats put each where it
//! begins: it stands on the pages from there on, until another one takes its place. The first of each
//! kind on a section's first page is the section's own (PageX::own); each later one is a mark in the text,
//! `part:<header|footer>:<both|even|odd>:<its html>`, which the editor lays out (pagelook.js) and both
//! formats write back as they had it. For formats that have headers by section only, `by_sections`
//! makes sections of them.
use crate::model::*;
use crate::pagex::SectionParts;

pub const PAGES: [&str; 3] = ["both", "even", "odd"];

/// The mark of a header (`footer`: a footer) for the pages `apply` (0 all, 1 even, 2 odd).
pub fn field(footer: bool, apply: u32, html: &str) -> String {
    format!("part:{}:{}:{html}", if footer { "footer" } else { "header" }, PAGES[(apply as usize).min(2)])
}

/// What such a mark says: footer, pages, its html.
pub fn parts(field: &str) -> Option<(bool, u32, &str)> {
    let (kind, rest) = field.strip_prefix("part:")?.split_once(':')?;
    let (pages, html) = rest.split_once(':')?;
    Some((kind == "footer", PAGES.iter().position(|p| *p == pages)? as u32, html))
}

/// The blocks of such a mark.
pub fn blocks(field: &str) -> Option<(bool, u32, Vec<Block>)> {
    let (footer, apply, html) = parts(field)?;
    Some((footer, apply, crate::import::html::read(html).blocks))
}

fn html_of(blocks: &[Block]) -> String {
    let empty = Document::new();
    crate::export::html::blocks(&mut crate::export::html::Ctx::notes(&empty), blocks)
}

/// The headers and footers of a document as they are read.
#[derive(Default)]
pub struct Bands {
    /// Those of the section being read that stand from its first page on.
    own: Vec<(bool, u32, Vec<Block>)>,
    /// The text being read is past the section's first page.
    past: bool,
    /// Where the last line stood on its page.
    at: Option<i64>,
    /// A header (footer) was marked before: every later one is too, as it takes its place.
    marked: [bool; 2],
    /// Each section's first block range, and which of its header and footer are for the odd pages alone.
    odd: Vec<(usize, [bool; 2])>,
}

impl Bands {
    /// A paragraph of the text begins: after a page break (not the section's first), with its first and last
    /// lines' places on the page. A line above the one before it is on a new page or in a new column.
    pub fn paragraph(&mut self, broken: bool, lines: Option<(i64, i64)>) {
        self.past |= broken;
        let Some((from, to)) = lines else { return };
        self.past |= self.at.is_some_and(|at| from < at);
        self.at = Some(to);
        // (A paragraph that itself goes on on the next page: what stands after it is past the first.)
        if to < from {
            self.at = Some(i64::MAX);
        }
    }

    /// A header or footer is read: the section's own, or a mark for the text.
    pub fn take(&mut self, footer: bool, apply: u32, blocks: Vec<Block>) -> Option<Inline> {
        let k = usize::from(footer);
        let same = self.own.iter().any(|(f, a, _)| *f == footer && (*a == apply || *a != 0 && apply == 0));
        if !self.past && !same && !self.marked[k] {
            self.own.push((footer, apply, blocks));
            return None;
        }
        self.marked[k] = true;
        Some(Inline::Field { field: field(footer, apply, &html_of(&blocks)) })
    }

    /// The end of a section, whose blocks are `from` on in the list of the sections.
    pub fn section(&mut self, from: usize, doc: &mut Document) -> SectionParts {
        (self.past, self.at) = (false, None);
        let mut own = SectionParts::default();
        let mut odd = [false; 2];
        for (k, (name, even)) in [("header", "evenHeader"), ("footer", "evenFooter")].into_iter().enumerate() {
            let mut of = [None, None, None];
            let (mine, rest) = std::mem::take(&mut self.own).into_iter().partition(|b| usize::from(b.0) == k);
            self.own = rest;
            for (_, apply, blocks) in mine {
                of[apply as usize] = Some(blocks);
            }
            let [all, even_one, odd_one] = of;
            if even_one.is_some() || odd_one.is_some() {
                doc.different_odd_even = true;
                odd[k] = true;
                if let Some(slot) = own.slot(even) {
                    *slot = even_one.or_else(|| all.clone());
                }
            }
            if let Some(slot) = own.slot(name) {
                *slot = odd_one.or(all);
            }
        }
        self.odd.push((from, odd));
        own
    }

    /// Where odd and even pages differ, a header for all pages is that of both.
    pub fn finish<'a>(&self, doc: &Document, pages: impl Iterator<Item = &'a mut PageSetup>) {
        if !doc.different_odd_even {
            return;
        }
        for (i, page) in pages.enumerate() {
            let Some((_, odd)) = self.odd.iter().find(|(from, _)| *from == i) else { continue };
            let Some(own) = page.x.own.as_deref_mut() else { continue };
            if !odd[0] {
                own.even_header.clone_from(&own.header);
            }
            if !odd[1] {
                own.even_footer.clone_from(&own.footer);
            }
        }
    }
}

/// Adds a line to the marked headers (footers) among `blocks`: the page number, which stands beside them.
pub fn add_line(blocks: &mut [Block], footer: bool, line: &Block) {
    let html = html_of(std::slice::from_ref(line));
    each(blocks, &mut |i| {
        if let Inline::Field { field } = i {
            if parts(field).is_some_and(|p| p.0 == footer) {
                field.push_str(&html);
            }
        }
    });
}

fn each(blocks: &mut [Block], f: &mut dyn FnMut(&mut Inline)) {
    for b in blocks {
        match b {
            Block::Paragraph(p) => p.inlines.iter_mut().for_each(&mut *f),
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| each(&mut c.blocks, f)),
            _ => {}
        }
    }
}

/// A stretch of text with one set of headers: what marks stand at its start, whether it starts a page.
#[derive(Default)]
struct Stretch {
    blocks: Vec<Block>,
    marks: Vec<(bool, u32, Vec<Block>)>,
    fresh: bool,
}

/// The document for a format that has headers by section only: a section begins where a mark stands.
pub fn by_sections(doc: &Document) -> Option<Document> {
    let marked = |b: &Block| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field.starts_with("part:"))));
    if !doc.blocks.iter().any(marked) {
        return None;
    }
    let mut out = Document { blocks: Vec::new(), ..doc.clone() };
    // The sections: their stretches, with the setup each has.
    let mut sections: Vec<(Vec<Stretch>, PageSetup)> = Vec::new();
    let mut now = vec![Stretch::default()];
    for block in &doc.blocks {
        let Some(last) = now.last_mut() else { continue };
        match block {
            Block::SectionBreak { page } => sections.push((std::mem::replace(&mut now, vec![Stretch::default()]), page.clone())),
            Block::Paragraph(p) if marked(block) => {
                let mut p = p.clone();
                let mut found = Vec::new();
                p.inlines.retain(|i| match i {
                    Inline::Field { field } => blocks(field).map(|b| found.push(b)).is_none(),
                    _ => true,
                });
                if last.blocks.is_empty() {
                    last.marks.extend(found);
                    last.blocks.push(Block::Paragraph(p));
                } else {
                    let broken = matches!(last.blocks.last(), Some(Block::PageBreak));
                    if broken {
                        last.blocks.pop();
                    }
                    let fresh = broken || std::mem::take(&mut p.page_break_before);
                    now.push(Stretch { blocks: vec![Block::Paragraph(p)], marks: found, fresh });
                }
            }
            _ => last.blocks.push(block.clone()),
        }
    }
    sections.push((now, doc.page.clone()));
    if !doc.different_odd_even && sections.iter().flat_map(|s| &s.0).flat_map(|s| &s.marks).any(|m| m.1 != 0) {
        out.different_odd_even = true;
        out.even_header.clone_from(&out.header);
        out.even_footer.clone_from(&out.footer);
        for own in sections.iter_mut().filter_map(|s| s.1.x.own.as_deref_mut()) {
            own.even_header.clone_from(&own.header);
            own.even_footer.clone_from(&own.footer);
        }
    }
    let odd_even = out.different_odd_even;
    let count = sections.len();
    for (i, (stretches, page)) in sections.into_iter().enumerate() {
        let n = stretches.len();
        for (k, stretch) in stretches.into_iter().enumerate() {
            let mut page = page.clone();
            if k > 0 {
                (page.x.own, page.x.restart, page.x.title_page) = (None, false, false);
                (page.start_number, page.continuous) = (1, !stretch.fresh);
            }
            let mut own = page.x.own.take().map(|o| *o).unwrap_or_default();
            for (footer, apply, blocks) in stretch.marks {
                let (plain, even) = if footer { ("footer", "evenFooter") } else { ("header", "evenHeader") };
                for (name, on) in [(plain, apply != 1), (even, apply == 1 || (apply == 0 && odd_even))] {
                    let slot = match (i + k, name) {
                        (0, "header") => Some(&mut out.header),
                        (0, "footer") => Some(&mut out.footer),
                        (0, "evenHeader") => Some(&mut out.even_header),
                        (0, _) => Some(&mut out.even_footer),
                        _ => None,
                    };
                    match slot {
                        Some(slot) if on => slot.clone_from(&blocks),
                        None if on => {
                            if let Some(slot) = own.slot(name) {
                                *slot = Some(blocks.clone());
                            }
                        }
                        _ => {}
                    }
                }
            }
            page.x.own = (!own.is_empty()).then(|| Box::new(own));
            out.blocks.extend(stretch.blocks);
            if i + 1 == count && k + 1 == n {
                out.page = page;
            } else {
                out.blocks.push(Block::SectionBreak { page });
            }
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_stays_and_the_later_ones_are_marks() {
        let mut b = Bands::default();
        let text = |t: &str| vec![Block::para("p", t)];
        assert!(b.take(false, 0, text("one")).is_none());
        b.paragraph(false, Some((0, 900)));
        b.paragraph(false, Some((1000, 2000)));
        // (Still on the first page: the section's own.)
        assert!(b.take(true, 1, text("even foot")).is_none());
        b.paragraph(false, Some((0, 100)));
        let Some(Inline::Field { field }) = b.take(false, 0, text("two")) else { panic!("no mark") };
        assert!(field.starts_with("part:header:both:<p") && field.contains("two"), "{field}");
        let mut doc = Document::new();
        let own = b.section(0, &mut doc);
        assert!(own.header.is_some() && own.footer.is_none() && own.even_footer.is_some() && doc.different_odd_even);
        doc.page.x.own = Some(Box::new(own));
        let mut page = doc.page.clone();
        b.finish(&doc, std::iter::once(&mut page));
        // A header for all pages, where odd and even footers differ, is on the even pages too.
        assert_eq!(page.x.own.as_ref().map(|o| o.even_header.clone()), Some(Some(text("one"))));
    }

    #[test]
    fn sections_are_made_of_the_marks() {
        let mark = |footer, apply, t: &str| Inline::Field { field: field(footer, apply, &html_of(&[Block::para("p", t)])) };
        let mut doc = Document::new();
        doc.header = vec![Block::para("p", "one")];
        let with = |i: Inline, t: &str| Block::Paragraph(Paragraph { inlines: vec![i, Inline::text(t)], ..Paragraph::text("p", "") });
        doc.blocks = vec![Block::para("p", "a"), Block::PageBreak, with(mark(false, 0, "two"), "b"), with(mark(true, 1, "foot"), "c")];
        let out = by_sections(&doc).expect("sections");
        let pages: Vec<&PageSetup> = out.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&out.page)).collect();
        assert_eq!(pages.len(), 3);
        assert!(pages[0].x.own.is_none() && !pages[1].continuous && pages[2].continuous && out.different_odd_even);
        let text = |b: &Option<Vec<Block>>| b.as_ref().map(|b| b.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None }).collect::<String>());
        let own = pages[1].x.own.as_ref().expect("own");
        assert_eq!((text(&own.header), text(&own.even_header)), (Some("two".into()), Some("two".into())));
        assert_eq!(text(&pages[2].x.own.as_ref().expect("own").even_footer), Some("foot".into()));
        assert!(!out.blocks.contains(&Block::PageBreak));
    }
}
