//! Markdown (GitHub flavoured): headings, emphasis, links, lists and task lists, tables,
//! code, quotes, pictures, footnotes. What Markdown cannot say (colours, fonts) is left out;
//! underline, highlight, sub/superscript use the HTML tags most renderers accept.

use super::{field_text, heading_id, ListCounter};
use crate::model::*;

pub fn write(doc: &Document) -> String {
    let mut out = String::new();
    if !doc.meta.title.is_empty() || !doc.meta.author.is_empty() {
        out.push_str("---\n");
        if !doc.meta.title.is_empty() {
            out.push_str(&format!("title: \"{}\"\n", doc.meta.title.replace('"', "\\\"")));
        }
        if !doc.meta.author.is_empty() {
            out.push_str(&format!("author: \"{}\"\n", doc.meta.author.replace('"', "\\\"")));
        }
        out.push_str("---\n\n");
    }
    blocks(doc, &doc.blocks, &mut out);
    if !doc.footnotes.is_empty() {
        out.push('\n');
        for note in &doc.footnotes {
            let mut text = String::new();
            blocks(doc, &note.blocks, &mut text);
            out.push_str(&format!("[^{}]: {}\n", note.id, text.trim().replace("\n\n", "\n    ")));
        }
    }
    while out.ends_with("\n\n") {
        out.pop();
    }
    out
}

fn blocks(doc: &Document, list: &[Block], out: &mut String) {
    let mut counter = ListCounter::default();
    let mut previous_list = false;
    for (index, block) in list.iter().enumerate() {
        match block {
            Block::Paragraph(p) => {
                let number = counter.next(p.list.as_ref());
                let text = inline_md(doc, &p.inlines);
                if let Some(list) = &p.list {
                    if !previous_list && !out.is_empty() && !out.ends_with("\n\n") {
                        out.push('\n');
                    }
                    out.push_str(&"    ".repeat(usize::from(list.level)));
                    if list.ordered {
                        out.push_str(&format!("{number}. "));
                    } else {
                        out.push_str("- ");
                    }
                    if let Some(checked) = list.checked {
                        out.push_str(if checked { "[x] " } else { "[ ] " });
                    }
                    out.push_str(&text);
                    out.push('\n');
                    previous_list = true;
                    continue;
                }
                if previous_list {
                    out.push('\n');
                }
                previous_list = false;
                let _ = heading_id(p, index);
                match p.style.as_str() {
                    "h1" | "title" => out.push_str(&format!("# {text}\n\n")),
                    "h2" => out.push_str(&format!("## {text}\n\n")),
                    "h3" => out.push_str(&format!("### {text}\n\n")),
                    "h4" => out.push_str(&format!("#### {text}\n\n")),
                    "h5" => out.push_str(&format!("##### {text}\n\n")),
                    "h6" => out.push_str(&format!("###### {text}\n\n")),
                    "subtitle" => out.push_str(&format!("*{text}*\n\n")),
                    "quote" | "intense" => out.push_str(&format!("> {}\n\n", text.replace('\n', "\n> "))),
                    "code" => {
                        // Consecutive code paragraphs form one fenced block.
                        let starts = !matches!(list.get(index.wrapping_sub(1)), Some(Block::Paragraph(q)) if q.style == "code" && q.list.is_none());
                        let ends = !matches!(list.get(index + 1), Some(Block::Paragraph(q)) if q.style == "code" && q.list.is_none());
                        if starts {
                            out.push_str("```\n");
                        }
                        out.push_str(&super::text::paragraph_text(doc, p));
                        out.push('\n');
                        if ends {
                            out.push_str("```\n\n");
                        }
                    }
                    _ => {
                        if text.trim().is_empty() {
                            continue;
                        }
                        out.push_str(&text);
                        out.push_str("\n\n");
                    }
                }
            }
            Block::Table(t) => {
                counter.next(None);
                if previous_list {
                    out.push('\n');
                }
                previous_list = false;
                // Markdown has no merged cells: the slots a merged cell covers stay empty.
                let grid = t.grid();
                let columns = grid.first().map(|l| l.len()).unwrap_or(0);
                for (index, line) in grid.iter().enumerate() {
                    let mut cells: Vec<String> = Vec::new();
                    for slot in line {
                        let Some(cell) = slot else {
                            cells.push(String::new());
                            continue;
                        };
                        let mut text = String::new();
                        for block in &cell.blocks {
                            if let Block::Paragraph(p) = block {
                                if !text.is_empty() {
                                    text.push_str("<br>");
                                }
                                text.push_str(&inline_md(doc, &p.inlines));
                            }
                        }
                        cells.push(text.replace('|', "\\|").replace('\n', "<br>"));
                    }
                    out.push_str(&format!("| {} |\n", cells.join(" | ")));
                    if index == 0 {
                        out.push_str(&format!("|{}\n", " --- |".repeat(columns)));
                    }
                }
                out.push('\n');
            }
            Block::ColumnBreak | Block::SubDoc(_) | Block::SubDocEnd => {}
            Block::PageBreak | Block::SectionBreak { .. } => {
                counter.next(None);
                previous_list = false;
                out.push_str("<div style=\"page-break-after: always\"></div>\n\n");
            }
            Block::Rule => {
                counter.next(None);
                previous_list = false;
                out.push_str("---\n\n");
            }
            Block::Toc { levels, label, .. } => {
                counter.next(None);
                previous_list = false;
                for (level, text, id) in super::toc_entries(doc, *levels, label) {
                    out.push_str(&format!("{}- [{}](#{})\n", "  ".repeat(usize::from(level - 1)), text, id));
                }
                out.push('\n');
            }
        }
    }
    if previous_list {
        out.push('\n');
    }
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if matches!(c, '\\' | '*' | '_' | '`' | '[' | ']' | '<' | '>') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn inline_md(doc: &Document, list: &[Inline]) -> String {
    let mut out = String::new();
    for inline in list {
        match inline {
            Inline::Text(run) => {
                if run.marks.del.is_some() {
                    continue;
                }
                let m = &run.marks;
                let raw = run.text.as_str();
                if raw.is_empty() {
                    continue;
                }
                if raw.trim().is_empty() {
                    out.push_str(raw);
                    continue;
                }
                // Emphasis markers must hug the text: keep outer spaces outside.
                let lead = &raw[..raw.len() - raw.trim_start().len()];
                let trail = &raw[raw.trim_end().len()..];
                let core = raw.trim();
                let mut text = if m.code { format!("`{core}`") } else { escape(core) };
                if !core.is_empty() {
                    if m.sup {
                        text = format!("<sup>{text}</sup>");
                    }
                    if m.sub {
                        text = format!("<sub>{text}</sub>");
                    }
                    if !m.underline.is_empty() {
                        text = format!("<u>{text}</u>");
                    }
                    if !m.highlight.is_empty() {
                        text = format!("<mark>{text}</mark>");
                    }
                    if m.strike {
                        text = format!("~~{text}~~");
                    }
                    if m.italic {
                        text = format!("*{text}*");
                    }
                    if m.bold {
                        text = format!("**{text}**");
                    }
                    if !m.link.is_empty() {
                        text = format!("[{text}]({})", m.link.replace(' ', "%20"));
                    }
                }
                out.push_str(lead);
                out.push_str(&text);
                out.push_str(trail);
            }
            Inline::Image(image) => out.push_str(&format!("![{}]({})", escape(&image.alt), image.src)),
            Inline::Break => out.push_str("  \n"),
            Inline::Tab => out.push_str("    "),
            Inline::Note { id, .. } => out.push_str(&format!("[^{id}]")),
            Inline::Field { field } => out.push_str(&field_text(doc, field)),
            Inline::Equation { tex, .. } => out.push_str(&format!("${tex}$")),
            Inline::Shape(shape) => out.push_str(&escape(&shape.text)),
        }
    }
    out
}
