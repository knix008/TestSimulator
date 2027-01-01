//! Styles of the user's own (StyleSpec with a name, ids "u-…"): put onto the text itself for the file
//! formats and programs that do not keep them.

use crate::model::*;

fn spec<'a>(styles: &'a [StyleSpec], id: &str) -> Option<&'a StyleSpec> {
    styles.iter().find(|s| s.id == id && s.is_own())
}

/// The style's letters on a run (what the run sets itself stays).
fn on_run(s: &StyleSpec, m: &mut Marks) {
    if m.font.is_empty() {
        m.font = s.font.clone();
    }
    if m.size <= 0.0 {
        m.size = s.size;
    }
    if m.color.is_empty() {
        m.color = s.color.clone();
    }
    m.bold |= s.bold == Some(true) && !m.x.no_bold;
    m.italic |= s.italic == Some(true) && !m.x.no_italic;
    if s.underline == Some(true) && m.underline.is_empty() {
        m.underline = "single".into();
    }
    if s.kind == "char" && m.highlight.is_empty() {
        m.highlight = s.shading.clone();
    }
}

fn on_paragraph(styles: &[StyleSpec], p: &mut Paragraph) {
    if let Some(s) = spec(styles, &p.style) {
        if p.align.is_empty() {
            p.align = s.align.clone();
        }
        p.space_before = p.space_before.or(s.space_before);
        p.space_after = p.space_after.or(s.space_after);
        if p.x.line().is_none() {
            if p.line_height.is_none() && s.line_height.is_some() && !crate::linefit::by_letters(&p.x.line_rule) {
                (p.line_height, p.x.line_rule) = (s.line_height, s.line_rule.clone());
            }
        }
        if p.indent_left == 0.0 {
            p.indent_left = s.indent_left.unwrap_or(0.0);
        }
        if p.indent_first == 0.0 {
            p.indent_first = s.indent_first.unwrap_or(0.0);
        }
        if p.shading.is_empty() {
            p.shading = s.shading.clone();
        }
        if p.border.is_empty() && !p.x.has_borders() {
            p.border = s.border.clone();
        }
        for inline in &mut p.inlines {
            if let Inline::Text(run) = inline {
                on_run(s, &mut run.marks);
            }
        }
        p.style = "p".into();
    }
    for inline in &mut p.inlines {
        if let Inline::Text(run) = inline {
            if let Some(s) = spec(styles, &run.marks.x.style) {
                on_run(s, &mut run.marks);
            }
            run.marks.x.style.clear();
        }
    }
}

fn walk(styles: &[StyleSpec], blocks: &mut [Block]) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => on_paragraph(styles, p),
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| walk(styles, &mut c.blocks)),
            _ => {}
        }
    }
}

/// The document with its own styles on the text (None: it has none).
pub fn flattened(doc: &Document) -> Option<Document> {
    if !doc.styles.iter().any(StyleSpec::is_own) {
        return None;
    }
    let mut out = doc.clone();
    let styles: Vec<StyleSpec> = std::mem::take(&mut out.styles).iter().map(|s| s.with_base(&doc.styles)).collect();
    for_each_story(&mut out, &mut |blocks| walk(&styles, blocks));
    out.styles = doc.styles.iter().filter(|s| !s.is_own()).cloned().collect();
    Some(out)
}

/// The document with the changes to the built-in styles on the text, for a format whose styles are fixed
/// (`rest`: what export/doc.rs does not put into the styles themselves).
pub fn built_in_flattened(doc: &Document, rest: bool) -> Option<Document> {
    if doc.styles.iter().all(|s| s.is_own() || s.is_empty()) {
        return None;
    }
    // (Under a name they pass for the user's own; the paragraph keeps its style.)
    let styles: Vec<StyleSpec> = doc.styles.iter().filter(|s| !s.is_own()).map(|s| StyleSpec { id: format!("u-{}", s.id), name: s.id.clone(), ..s.clone() }).map(|s| if rest { StyleSpec { id: s.id, name: s.name, line_height: s.line_height, line_rule: s.line_rule, indent_left: s.indent_left, indent_first: s.indent_first, shading: s.shading, border: s.border, underline: s.underline, ..Default::default() } } else { s }).collect();
    fn each(styles: &[StyleSpec], blocks: &mut [Block]) {
        for b in blocks {
            match b {
                Block::Paragraph(p) => {
                    let id = std::mem::take(&mut p.style);
                    let sets: Vec<String> = p.inlines.iter().map(|i| if let Inline::Text(r) = i { r.marks.x.style.clone() } else { String::new() }).collect();
                    p.style = format!("u-{id}");
                    on_paragraph(styles, p);
                    p.style = id;
                    for (i, set) in p.inlines.iter_mut().zip(sets) {
                        if let Inline::Text(r) = i {
                            r.marks.x.style = set;
                        }
                    }
                }
                Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| each(styles, &mut c.blocks)),
                _ => {}
            }
        }
    }
    let mut out = doc.clone();
    for_each_story(&mut out, &mut |blocks| each(&styles, blocks));
    Some(out)
}

/// The document with the styles of letters on the text, for formats that only have those of paragraphs.
pub fn letters_flattened(doc: &Document) -> Option<Document> {
    if !doc.styles.iter().any(|s| s.is_own() && s.kind == "char") {
        return None;
    }
    let mut out = doc.clone();
    let styles: Vec<StyleSpec> = doc.styles.iter().filter(|s| s.kind == "char").map(|s| s.with_base(&doc.styles)).collect();
    for_each_story(&mut out, &mut |blocks| walk(&styles, blocks));
    out.styles.retain(|s| s.kind != "char");
    Some(out)
}

/// Whether a paragraph style makes its letters bold, italic.
pub(crate) fn heavy(styles: &[StyleSpec], id: &str) -> (bool, bool) {
    let (mut at, mut bold, mut italic) = (id, None, None);
    for _ in 0..8 {
        let Some(s) = styles.iter().find(|s| s.id == at) else { break };
        bold = bold.or(s.bold);
        italic = italic.or(s.italic);
        if !s.is_own() || s.base.is_empty() || s.base == at {
            break;
        }
        at = &s.base;
    }
    let heading = matches!(at, "h1" | "h2" | "h3" | "h4" | "h5" | "h6");
    (bold.unwrap_or(heading), italic.unwrap_or(matches!(at, "h4" | "quote" | "intense" | "caption")))
}

/// "Not bold" and "not italic" stay only where the paragraph's style would make the letters so.
pub fn settle_plain(doc: &mut Document) {
    fn walk(styles: &[StyleSpec], blocks: &mut [Block], head: bool) {
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    let (bold, italic) = heavy(styles, &p.style);
                    let mut changed = false;
                    for inline in &mut p.inlines {
                        if let Inline::Text(run) = inline {
                            let m = &mut run.marks;
                            // (A character style may make it bold too.)
                            let kept = !m.x.style.is_empty();
                            let now = (m.x.no_bold && !m.bold && (bold || head || kept), m.x.no_italic && !m.italic && (italic || kept));
                            changed |= now != (m.x.no_bold, m.x.no_italic);
                            (m.x.no_bold, m.x.no_italic) = now;
                        }
                    }
                    if changed {
                        p.inlines = crate::import::merge_runs(std::mem::take(&mut p.inlines));
                    }
                }
                Block::Table(t) => {
                    let heads = if t.x.plain_heads { 0 } else { t.header_rows as usize };
                    for (r, row) in t.rows.iter_mut().enumerate() {
                        for cell in &mut row.cells {
                            walk(styles, &mut cell.blocks, r < heads);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let styles = doc.styles.clone();
    for_each_story(doc, &mut |blocks| walk(&styles, blocks, false));
}

/// Runs `change` on every list of blocks of the document: the text, headers, footers, notes.
pub fn for_each_story(out: &mut Document, change: &mut dyn FnMut(&mut Vec<Block>)) {
    for list in [&mut out.blocks, &mut out.header, &mut out.footer, &mut out.first_header, &mut out.first_footer, &mut out.even_header, &mut out.even_footer] {
        change(list);
    }
    for note in out.footnotes.iter_mut().chain(&mut out.endnotes) {
        change(&mut note.blocks);
    }
    let pages = out.blocks.iter_mut().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&mut out.page));
    for own in pages.filter_map(|p| p.x.own.as_mut()) {
        for (name, ..) in crate::pagex::PARTS {
            if let Some(Some(list)) = own.slot(name) {
                change(list);
            }
        }
    }
}
