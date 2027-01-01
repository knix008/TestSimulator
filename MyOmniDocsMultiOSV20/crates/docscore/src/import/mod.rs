//! Importers: each reads one family of files into the document model.

pub mod csv;
pub mod doc;
pub mod docx;
pub mod epub;
pub mod html;
pub mod hwp;
pub mod hwpdoc;
pub mod hwp3;
pub mod hwp_form;
pub mod hwp_lines;
pub mod hwp_lock;
pub mod hwp_object;
pub mod hwp_ole;
pub mod hwp_table;
pub mod hwp_video;
pub mod hwpx;
pub mod markdown;
pub mod odf;
pub mod pages;
pub mod ppt;
pub mod pptx;
pub mod rtf;
pub mod sheet;
pub mod text;

use crate::model::{Inline, Marks, Paragraph, TextRun};

/// Appends text, joining it to the previous run when the marks are the same.
pub fn push_text(inlines: &mut Vec<Inline>, text: &str, marks: &Marks) {
    if text.is_empty() {
        return;
    }
    if let Some(Inline::Text(last)) = inlines.last_mut() {
        // (Each ruby word and each enclosed letter is one of its own.)
        if &last.marks == marks && marks.ruby.is_empty() && marks.enclose.is_empty() && !marks.stack {
            last.text.push_str(text);
            return;
        }
    }
    inlines.push(Inline::Text(TextRun { text: text.to_string(), marks: marks.clone() }));
}

/// Joins neighbouring runs with the same marks (after an importer pushed them one by one).
pub fn merge_runs(inlines: Vec<Inline>) -> Vec<Inline> {
    let mut out: Vec<Inline> = Vec::with_capacity(inlines.len());
    for inline in inlines {
        match inline {
            Inline::Text(run) => push_text(&mut out, &run.text, &run.marks),
            other => out.push(other),
        }
    }
    out
}

/// Paragraph style id from a style name used by other word processors and HTML.
/// A task list item written as a list item that starts with a box character (Word, RTF, ODF).
/// The box may be a run of its own (another font) with the space in the next run.
/// A drop cap's letter, read as a paragraph of its own, put back where it belongs.
pub fn put_drop_cap(p: &mut Paragraph, letter: Vec<Inline>, lines: u8) {
    let mut inlines = letter;
    // The letter keeps the text's own formatting (not the frame's big size).
    let marks = p.inlines.iter().find_map(|i| if let Inline::Text(r) = i { Some(r.marks.clone()) } else { None });
    for inline in inlines.iter_mut() {
        if let (Inline::Text(run), Some(m)) = (inline, marks.as_ref()) {
            run.marks = m.clone();
        }
    }
    inlines.append(&mut p.inlines);
    p.inlines = merge_runs(inlines);
    p.drop_cap = lines.clamp(2, 10);
}

pub fn take_task_box(p: &mut crate::model::Paragraph) {
    let Some(list) = p.list.as_mut() else { return };
    let Some(Inline::Text(run)) = p.inlines.first_mut() else { return };
    let checked = match run.text.chars().next() {
        Some('☐') => false,
        Some('☑') | Some('☒') => true,
        _ => return,
    };
    let rest = run.text.chars().skip(1).collect::<String>();
    let followed_by_space = rest.starts_with(' ') || rest.starts_with('\u{a0}');
    if rest.is_empty() {
        p.inlines.remove(0);
        match p.inlines.first_mut() {
            Some(Inline::Text(next)) if next.text.starts_with(' ') || next.text.starts_with('\u{a0}') => {
                next.text = next.text.chars().skip(1).collect();
                if next.text.is_empty() {
                    p.inlines.remove(0);
                }
            }
            Some(Inline::Tab) => {
                p.inlines.remove(0);
            }
            _ => {}
        }
    } else if followed_by_space {
        run.text = rest.chars().skip(1).collect();
        if run.text.is_empty() {
            p.inlines.remove(0);
        }
    } else {
        return;
    }
    list.checked = Some(checked);
}

pub fn style_from_name(name: &str) -> Option<&'static str> {
    let lower = name.trim().to_ascii_lowercase().replace(['_', '-'], " ");
    let compact = lower.replace(' ', "");
    for level in 1..=6u8 {
        let names = [format!("heading {level}"), format!("heading{level}"), format!("h{level}"), format!("제목 {level}"), format!("제목{level}")];
        if names.iter().any(|n| *n == lower || n.replace(' ', "") == compact) {
            return Some(["h1", "h2", "h3", "h4", "h5", "h6"][usize::from(level - 1)]);
        }
    }
    Some(match compact.as_str() {
        "title" | "제목" | "doctitle" => "title",
        "subtitle" | "부제" | "부제목" => "subtitle",
        "quote" | "quotations" | "blocktext" | "인용" | "인용문" | "blockquote" => "quote",
        "intensequote" | "강한인용" | "강한인용문" => "intense",
        "caption" | "캡션" => "caption",
        "nospacing" | "간격없음" => "nospacing",
        "code" | "sourcecode" | "htmlpreformatted" | "preformattedtext" | "plaintext" | "macrotext" | "codeblock" => "code",
        _ => return None,
    })
}
