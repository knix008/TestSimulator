//! Plain text, code-like text (JSON, XML) and single pictures.

use crate::model::*;
use crate::util;

/// One paragraph per line; tabs stay tabs; a form feed starts a new page.
pub fn read(text: &str) -> Document {
    let mut doc = Document::new();
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    for line in text.split('\n') {
        let mut pieces = line.split('\u{c}').peekable();
        while let Some(piece) = pieces.next() {
            let mut inlines = Vec::new();
            for (index, part) in piece.split('\t').enumerate() {
                if index > 0 {
                    inlines.push(Inline::Tab);
                }
                if !part.is_empty() {
                    inlines.push(Inline::text(part));
                }
            }
            doc.blocks.push(Block::Paragraph(Paragraph::styled("p", inlines)));
            if pieces.peek().is_some() {
                doc.blocks.push(Block::PageBreak);
            }
        }
    }
    if text.ends_with('\n') && doc.blocks.len() > 1 {
        doc.blocks.pop();
    }
    doc
}

/// Each line as a code paragraph (monospaced, spaces kept).
pub fn read_code(text: &str) -> Document {
    let mut doc = Document::new();
    let pretty = serde_json::from_str::<serde_json::Value>(text).ok().and_then(|v| serde_json::to_string_pretty(&v).ok());
    let source = pretty.as_deref().unwrap_or(text).replace("\r\n", "\n");
    for line in source.trim_end_matches('\n').split('\n') {
        doc.blocks.push(Block::para("code", &line.replace('\t', "    ")));
    }
    doc
}

/// A picture file: one paragraph holding it, at most the text width.
pub fn read_image(bytes: &[u8], name: &str) -> Document {
    let mut doc = Document::new();
    let max_width = util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right);
    let (w, h) = util::image_size(bytes).map(|(w, h)| (w as f32 * 0.75, h as f32 * 0.75)).unwrap_or((0.0, 0.0));
    let scale = if w > max_width { max_width / w } else { 1.0 };
    let image = Image { src: util::data_url(bytes, &name.to_ascii_lowercase()), width: util::round2(w * scale), height: util::round2(h * scale), alt: name.to_string(), ..Default::default() };
    let mut p = Paragraph::styled("p", vec![Inline::Image(image)]);
    p.align = "center".into();
    doc.blocks.push(Block::Paragraph(p));
    doc
}
