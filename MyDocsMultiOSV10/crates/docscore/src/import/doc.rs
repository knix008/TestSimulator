//! Word 97–2003 (.doc): the text through the piece table, with paragraphs, tables
//! (cell / row marks), page breaks, tabs and line breaks. Field codes are hidden, their results shown.

use crate::model::*;
use std::io::Read;

pub fn read(bytes: &[u8]) -> crate::util::Result<Document> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(|e| format!("not a Word 97-2003 file: {e}"))?;
    let word = stream(&mut cfb, "/WordDocument").ok_or("the WordDocument stream is missing")?;
    if word.len() < 0x1AA {
        return Err("the Word document is too short".into());
    }
    let u16_at = |data: &[u8], i: usize| data.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).unwrap_or(0);
    let u32_at = |data: &[u8], i: usize| data.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0);
    if u16_at(&word, 0) != 0xA5EC {
        return Err("this is not a Word document".into());
    }
    if u16_at(&word, 0x0A) & 0x0100 != 0 {
        return Err("encrypted Word documents cannot be opened".into());
    }
    let table_name = if u16_at(&word, 0x0A) & 0x0200 != 0 { "/1Table" } else { "/0Table" };
    let table = stream(&mut cfb, table_name).unwrap_or_default();
    let ccp_text = u32_at(&word, 0x4C) as usize;
    let fc_clx = u32_at(&word, 0x01A2) as usize;
    let lcb_clx = u32_at(&word, 0x01A6) as usize;
    let text = piece_text(&word, &table, fc_clx, lcb_clx).unwrap_or_else(|| {
        // No piece table (very old files): the text is one run of 8-bit characters.
        let (min, max) = (u32_at(&word, 0x18) as usize, u32_at(&word, 0x1C) as usize);
        word.get(min..max.min(word.len())).map(|b| encoding_rs::WINDOWS_1252.decode(b).0.into_owned()).unwrap_or_default()
    });
    let main: String = text.chars().take(if ccp_text > 0 { ccp_text } else { usize::MAX }).collect();
    let mut doc = Document::new();
    doc.blocks = blocks_from_text(&main);
    read_summary(&mut cfb, &mut doc);
    Ok(doc)
}

fn stream(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    cfb.open_stream(name).ok()?.read_to_end(&mut out).ok()?;
    Some(out)
}

fn piece_text(word: &[u8], table: &[u8], fc_clx: usize, lcb_clx: usize) -> Option<String> {
    let clx = table.get(fc_clx..fc_clx.checked_add(lcb_clx)?)?;
    let mut i = 0;
    // Skip the Prc entries.
    while clx.get(i) == Some(&0x01) {
        let size = usize::from(u16::from_le_bytes([*clx.get(i + 1)?, *clx.get(i + 2)?]));
        i += 3 + size;
    }
    if clx.get(i) != Some(&0x02) {
        return None;
    }
    let lcb = u32::from_le_bytes(clx.get(i + 1..i + 5)?.try_into().ok()?) as usize;
    let plc = clx.get(i + 5..i + 5 + lcb)?;
    let n = (lcb.checked_sub(4)?) / 12;
    let cp = |k: usize| u32::from_le_bytes(plc[k * 4..k * 4 + 4].try_into().unwrap_or([0; 4])) as usize;
    let mut out = String::new();
    for k in 0..n {
        let pcd = &plc[(n + 1) * 4 + k * 8..(n + 1) * 4 + k * 8 + 8];
        let fc = u32::from_le_bytes(pcd[2..6].try_into().ok()?);
        let count = cp(k + 1).saturating_sub(cp(k));
        if fc & 0x4000_0000 != 0 {
            let start = ((fc & !0x4000_0000) / 2) as usize;
            let slice = word.get(start..(start + count).min(word.len()))?;
            out.push_str(&encoding_rs::WINDOWS_1252.decode(slice).0);
        } else {
            let start = fc as usize;
            let slice = word.get(start..(start + count * 2).min(word.len()))?;
            let units: Vec<u16> = slice.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            out.push_str(&String::from_utf16_lossy(&units));
        }
    }
    Some(out)
}

/// Builds blocks from Word's text stream: \r ends a paragraph, \x07 ends a cell (two in a row end a row),
/// \x0c is a page or section break, \x0b a line break, \x13…\x14…\x15 a field (code hidden).
pub fn blocks_from_text(text: &str) -> Vec<Block> {
    let mut blocks = Vec::new();
    let mut inlines: Vec<Inline> = Vec::new();
    let mut run = String::new();
    let mut field_depth = 0u32;
    let mut hiding = Vec::new();
    // Table state.
    let mut table: Option<Table> = None;
    let mut row = Row::default();
    let mut cell_blocks: Vec<Block> = Vec::new();
    let mut last_was_cell_end = false;

    let flush_run = |run: &mut String, inlines: &mut Vec<Inline>| {
        if !run.is_empty() {
            inlines.push(Inline::text(run));
            run.clear();
        }
    };
    for c in text.chars() {
        if c == '\u{13}' {
            field_depth += 1;
            hiding.push(true);
            continue;
        }
        if c == '\u{14}' {
            if let Some(top) = hiding.last_mut() {
                *top = false;
            }
            continue;
        }
        if c == '\u{15}' {
            field_depth = field_depth.saturating_sub(1);
            hiding.pop();
            continue;
        }
        if hiding.iter().any(|h| *h) {
            continue;
        }
        let _ = field_depth;
        match c {
            '\r' => {
                flush_run(&mut run, &mut inlines);
                let p = Block::Paragraph(Paragraph::styled("p", std::mem::take(&mut inlines)));
                // Inside a row (cells already read) or a cell with several paragraphs: the paragraph is cell content.
                if !row.cells.is_empty() || !cell_blocks.is_empty() {
                    cell_blocks.push(p);
                } else {
                    if let Some(t) = table.take() {
                        blocks.push(Block::Table(t));
                    }
                    blocks.push(p);
                }
                last_was_cell_end = false;
            }
            '\u{7}' => {
                flush_run(&mut run, &mut inlines);
                if last_was_cell_end && inlines.is_empty() && cell_blocks.is_empty() {
                    // Row end.
                    table.get_or_insert_with(|| Table { borders: "grid".into(), ..Default::default() }).rows.push(std::mem::take(&mut row));
                    last_was_cell_end = false;
                } else {
                    let mut content = std::mem::take(&mut cell_blocks);
                    content.push(Block::Paragraph(Paragraph::styled("p", std::mem::take(&mut inlines))));
                    row.cells.push(Cell { blocks: content, ..Default::default() });
                    table.get_or_insert_with(|| Table { borders: "grid".into(), ..Default::default() });
                    last_was_cell_end = true;
                }
            }
            '\u{c}' => {
                flush_run(&mut run, &mut inlines);
                if !inlines.is_empty() {
                    blocks.push(Block::Paragraph(Paragraph::styled("p", std::mem::take(&mut inlines))));
                }
                if let Some(t) = table.take() {
                    blocks.push(Block::Table(t));
                }
                blocks.push(Block::PageBreak);
                last_was_cell_end = false;
            }
            '\u{b}' => {
                flush_run(&mut run, &mut inlines);
                inlines.push(Inline::Break);
            }
            '\t' => {
                flush_run(&mut run, &mut inlines);
                inlines.push(Inline::Tab);
            }
            '\u{1e}' => run.push('\u{2011}'),
            '\u{1f}' => run.push('\u{ad}'),
            '\u{1}' | '\u{8}' | '\u{2}' | '\u{5}' | '\u{0}' => {}
            c if (c as u32) < 0x20 => {}
            c => {
                if last_was_cell_end && table.is_some() {
                    // Text after a cell mark that is not a row end: the next cell.
                    last_was_cell_end = false;
                }
                run.push(c);
            }
        }
    }
    flush_run(&mut run, &mut inlines);
    if !inlines.is_empty() {
        blocks.push(Block::Paragraph(Paragraph::styled("p", inlines)));
    }
    if let Some(mut t) = table.take() {
        if !row.cells.is_empty() {
            t.rows.push(row);
        }
        blocks.push(Block::Table(t));
    }
    // Rows must have the same number of cells to show as a grid: pad short ones.
    for block in &mut blocks {
        if let Block::Table(t) = block {
            let width = t.rows.iter().map(|r| r.cells.len()).max().unwrap_or(0);
            for r in &mut t.rows {
                while r.cells.len() < width {
                    r.cells.push(Cell { blocks: vec![Block::para("p", "")], ..Default::default() });
                }
            }
        }
    }
    if blocks.is_empty() {
        blocks.push(Block::para("p", ""));
    }
    blocks
}

/// Title and author from the OLE summary information.
fn read_summary(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, doc: &mut Document) {
    let Some(data) = stream(cfb, "/\u{5}SummaryInformation") else { return };
    let u32_at = |i: usize| data.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0) as usize;
    let section = u32_at(44 + 4 * 0);
    let count = u32_at(section + 4);
    for k in 0..count.min(64) {
        let id = u32_at(section + 8 + k * 8);
        let offset = section + u32_at(section + 12 + k * 8);
        if u32_at(offset) != 30 {
            continue;
        }
        let len = u32_at(offset + 4);
        let Some(raw) = data.get(offset + 8..offset + 8 + len) else { continue };
        let text = crate::util::decode_text(raw).trim_end_matches('\0').trim().to_string();
        match id {
            2 => doc.meta.title = text,
            3 => doc.meta.subject = text,
            4 => doc.meta.author = text,
            5 => doc.meta.keywords = text,
            6 => doc.meta.description = text,
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_stream_structure() {
        let blocks = blocks_from_text("Title\rA\u{7}B\u{7}\u{7}C\u{7}D\u{7}\u{7}After\rx\u{13} PAGE \u{14}3\u{15}y\u{c}End\r");
        assert!(matches!(&blocks[0], Block::Paragraph(p) if p.plain() == "Title"));
        let Block::Table(t) = &blocks[1] else { panic!("table expected: {blocks:?}") };
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.rows[1].cells.len(), 2);
        assert!(matches!(&blocks[2], Block::Paragraph(p) if p.plain() == "After"));
        assert!(matches!(&blocks[3], Block::Paragraph(p) if p.plain() == "x3y"));
        assert!(matches!(&blocks[4], Block::PageBreak));
    }
}
