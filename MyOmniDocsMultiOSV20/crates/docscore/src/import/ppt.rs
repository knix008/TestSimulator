//! Binary presentations, 97–2003 (.ppt): the slides' outline text (titles and body) from the record stream.

use crate::model::*;
use std::io::Read;

const SLIDE_LIST_WITH_TEXT: u16 = 0x0FF0;
const SLIDE_PERSIST_ATOM: u16 = 0x03F3;
const TEXT_HEADER_ATOM: u16 = 0x0F9F;
const TEXT_CHARS_ATOM: u16 = 0x0FA0;
const TEXT_BYTES_ATOM: u16 = 0x0FA8;
const SLIDE_CONTAINER: u16 = 0x03EE;
const MAIN_MASTER: u16 = 0x03F8;
const NOTES_CONTAINER: u16 = 0x03F0;

struct Record<'a> {
    version: u16,
    instance: u16,
    kind: u16,
    data: &'a [u8],
}

fn records(data: &[u8]) -> Vec<Record<'_>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 <= data.len() {
        let head = u16::from_le_bytes([data[i], data[i + 1]]);
        let kind = u16::from_le_bytes([data[i + 2], data[i + 3]]);
        let len = u32::from_le_bytes([data[i + 4], data[i + 5], data[i + 6], data[i + 7]]) as usize;
        let end = (i + 8).saturating_add(len).min(data.len());
        out.push(Record { version: head & 0x0F, instance: head >> 4, kind, data: &data[i + 8..end] });
        i = end;
    }
    out
}

#[derive(Default)]
struct Slide {
    texts: Vec<(u32, String)>,
}

pub fn read(bytes: &[u8]) -> crate::util::Result<Document> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(|e| format!("not a 97-2003 .ppt file: {e}"))?;
    let mut data = Vec::new();
    cfb.open_stream("/PowerPoint Document").map_err(|_| "the PowerPoint Document stream is missing")?.read_to_end(&mut data).map_err(|e| e.to_string())?;
    let mut slides = outline_slides(&data);
    if slides.iter().all(|s| s.texts.is_empty()) {
        slides = drawing_slides(&data);
    }
    let mut doc = Document::new();
    doc.page.width = 297.0;
    doc.page.height = 210.0;
    for (index, slide) in slides.iter().enumerate() {
        if index > 0 {
            doc.blocks.push(Block::PageBreak);
        }
        let mut titled = false;
        for (kind, text) in &slide.texts {
            let title = matches!(kind, 0 | 6) && !titled;
            for (line_index, line) in text.split(['\r', '\u{b}']).enumerate() {
                if line.trim().is_empty() {
                    continue;
                }
                if title && line_index == 0 {
                    doc.blocks.push(Block::para("h2", line.trim()));
                    titled = true;
                } else if matches!(kind, 1 | 5 | 7) {
                    let mut p = Paragraph::text("p", line.trim());
                    p.list = Some(ListInfo { ordered: false, level: 0, format: "disc".into(), start: 1, checked: None });
                    doc.blocks.push(Block::Paragraph(p));
                } else {
                    doc.blocks.push(Block::para("p", line.trim()));
                }
            }
        }
        if !titled {
            let at = doc.blocks.len() - doc.blocks.iter().rev().take_while(|b| !matches!(b, Block::PageBreak)).count();
            doc.blocks.insert(at, Block::para("h2", &format!("{}", index + 1)));
        }
    }
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

fn atom_text(record: &Record) -> Option<String> {
    match record.kind {
        TEXT_CHARS_ATOM => {
            let units: Vec<u16> = record.data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            Some(String::from_utf16_lossy(&units))
        }
        TEXT_BYTES_ATOM => Some(encoding_rs::WINDOWS_1252.decode(record.data).0.into_owned()),
        _ => None,
    }
}

/// The outline (SlideListWithText, instance 0 = slides): what the Outline view shows.
fn outline_slides(data: &[u8]) -> Vec<Slide> {
    let mut slides = Vec::new();
    fn walk(data: &[u8], slides: &mut Vec<Slide>, inside: bool) {
        let mut kind = 4u32;
        for record in records(data) {
            if record.version == 0x0F {
                let list = record.kind == SLIDE_LIST_WITH_TEXT && record.instance == 0;
                if record.kind == SLIDE_LIST_WITH_TEXT && record.instance != 0 {
                    continue;
                }
                walk(record.data, slides, inside || list);
                continue;
            }
            if !inside {
                continue;
            }
            match record.kind {
                SLIDE_PERSIST_ATOM => slides.push(Slide::default()),
                TEXT_HEADER_ATOM => kind = record.data.get(0..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(4),
                _ => {
                    if let (Some(text), Some(slide)) = (atom_text(&record), slides.last_mut()) {
                        slide.texts.push((kind, text));
                    }
                }
            }
        }
    }
    walk(data, &mut slides, false);
    slides
}

/// Fallback: the text boxes of every slide container (masters and notes skipped).
fn drawing_slides(data: &[u8]) -> Vec<Slide> {
    let mut slides = Vec::new();
    fn collect(data: &[u8], slide: &mut Slide) {
        let mut kind = 4u32;
        for record in records(data) {
            if record.version == 0x0F {
                collect(record.data, slide);
            } else if record.kind == TEXT_HEADER_ATOM {
                kind = record.data.get(0..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(4);
            } else if let Some(text) = atom_text(&record) {
                slide.texts.push((kind, text));
            }
        }
    }
    fn walk(data: &[u8], slides: &mut Vec<Slide>) {
        for record in records(data) {
            if record.version != 0x0F || record.kind == MAIN_MASTER || record.kind == NOTES_CONTAINER {
                continue;
            }
            if record.kind == SLIDE_CONTAINER {
                let mut slide = Slide::default();
                collect(record.data, &mut slide);
                slides.push(slide);
            } else {
                walk(record.data, slides);
            }
        }
    }
    walk(data, &mut slides);
    slides
}
