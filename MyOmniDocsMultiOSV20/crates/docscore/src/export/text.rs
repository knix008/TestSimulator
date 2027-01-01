//! Plain text (list markers, tables with tabs) and CSV (the tables).

use super::{field_text, ListCounter};
use crate::model::*;
use crate::util;

pub fn write(doc: &Document) -> String {
    let mut out = String::new();
    blocks(doc, &doc.blocks, &mut out);
    if !doc.footnotes.is_empty() {
        out.push_str("\n----------\n");
        for note in &doc.footnotes {
            let mut text = String::new();
            blocks(doc, &note.blocks, &mut text);
            out.push_str(&format!("[{}] {}", note.id, text.trim_start()));
        }
    }
    // Windows-friendly line ends are left to the app; the core writes \n.
    out
}

fn blocks(doc: &Document, list: &[Block], out: &mut String) {
    let mut counter = ListCounter::default();
    for block in list {
        match block {
            Block::Paragraph(p) => {
                let number = counter.next(p.list.as_ref());
                if let Some(list) = &p.list {
                    out.push_str(&"    ".repeat(usize::from(list.level)));
                    match list.checked {
                        Some(true) => out.push_str("[x] "),
                        Some(false) => out.push_str("[ ] "),
                        None => {
                            out.push_str(&util::list_marker(&list.format, list.ordered, number));
                            out.push(' ');
                        }
                    }
                }
                out.push_str(&paragraph_text(doc, p));
                out.push('\n');
            }
            Block::Table(t) => {
                counter.next(None);
                for row in &t.rows {
                    let cells: Vec<String> = row
                        .cells
                        .iter()
                        .map(|c| {
                            let mut text = String::new();
                            blocks(doc, &c.blocks, &mut text);
                            text.trim_end().replace('\n', " ")
                        })
                        .collect();
                    out.push_str(&cells.join("\t"));
                    out.push('\n');
                }
            }
            Block::ColumnBreak | Block::SubDoc(_) | Block::SubDocEnd => {}
            Block::PageBreak | Block::SectionBreak { .. } => {
                counter.next(None);
                out.push('\u{c}');
                out.push('\n');
            }
            Block::Rule => {
                counter.next(None);
                out.push_str("----------\n");
            }
            Block::Toc { levels, label, .. } => {
                counter.next(None);
                for (level, text, _) in super::toc_entries(doc, *levels, label) {
                    out.push_str(&"  ".repeat(usize::from(level - 1)));
                    out.push_str(&text);
                    out.push('\n');
                }
            }
        }
    }
}

pub fn paragraph_text(doc: &Document, p: &Paragraph) -> String {
    let mut out = String::new();
    for inline in &p.inlines {
        match inline {
            Inline::Text(run) if run.marks.del.is_none() => {
                if run.marks.caps {
                    out.push_str(&run.text.to_uppercase());
                } else {
                    out.push_str(&run.text);
                }
            }
            Inline::Tab => out.push('\t'),
            Inline::Break => out.push('\n'),
            Inline::Note { id, .. } => out.push_str(&format!("[{id}]")),
            Inline::Field { field } => out.push_str(&field_text(doc, field)),
            Inline::Equation { tex, .. } => out.push_str(tex),
            Inline::Shape(shape) => out.push_str(&shape.text),
            Inline::Image(image) if !image.alt.is_empty() => out.push_str(&format!("[{}]", image.alt)),
            _ => {}
        }
    }
    out
}

pub fn write_csv(doc: &Document) -> String {
    let mut out = String::new();
    let quote = |text: &str| {
        if text.contains([',', '"', '\n', '\r']) || text.starts_with(' ') || text.ends_with(' ') {
            format!("\"{}\"", text.replace('"', "\"\""))
        } else {
            text.to_string()
        }
    };
    let mut tables = 0;
    for block in &doc.blocks {
        if let Block::Table(t) = block {
            if tables > 0 {
                out.push('\n');
            }
            tables += 1;
            // Merged cells leave the slots they cover empty, so the columns line up.
            for line in t.grid() {
                let cells: Vec<String> = line
                    .iter()
                    .map(|slot| match slot {
                        Some(c) => {
                            let mut text = String::new();
                            blocks(doc, &c.blocks, &mut text);
                            quote(text.trim_end())
                        }
                        None => String::new(),
                    })
                    .collect();
                out.push_str(&cells.join(","));
                out.push_str("\r\n");
            }
        }
    }
    if tables == 0 {
        for p in doc.paragraphs() {
            out.push_str(&quote(&paragraph_text(doc, p)));
            out.push_str("\r\n");
        }
    }
    out
}
