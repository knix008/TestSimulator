//! Apple Pages (.pages).
//!
//! * Pages '09: a zip with index.xml (or index.xml.gz) — paragraphs read from the text body.
//! * Pages 5 and later (iWork 2013+): Index/Document.iwa — Snappy-compressed protobuf archives;
//!   the body text is the StorageArchive (message type 2001) of kind BODY. Paragraph styles are
//!   not read; headings are not known. When no text is found the document's preview picture is shown.

use crate::model::*;
use crate::util::{self, ZipIn};
use std::io::Read;

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    let mut doc = Document::new();
    if let Some(xml) = zip.text("index.xml").or_else(|| zip.bytes("index.xml.gz").and_then(|gz| gunzip(&gz))) {
        doc.blocks = pages09(&xml);
    } else if let Some(iwa) = zip.bytes("Index/Document.iwa") {
        let data = iwa_decompress(&iwa).ok_or("the Pages document could not be decompressed")?;
        doc.blocks = body_text(&data).map(|text| paragraphs(&text)).unwrap_or_default();
    }
    if doc.blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty())) {
        doc.blocks.clear();
        let preview = ["preview.jpg", "QuickLook/Thumbnail.jpg", "preview-web.jpg", "QuickLook/Preview.jpg"].iter().find_map(|name| zip.bytes(name));
        if let Some(picture) = preview {
            doc = super::text::read_image(&picture, "preview.jpg");
        } else {
            return Err("no text was found in the Pages document".into());
        }
    }
    Ok(doc)
}

fn gunzip(bytes: &[u8]) -> Option<String> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(bytes).read_to_end(&mut out).ok()?;
    Some(util::decode_text(&out))
}

fn pages09(xml: &str) -> Vec<Block> {
    let Ok(doc) = util::parse_xml(xml) else { return Vec::new() };
    let Some(body) = doc.descendants().find(|n| n.tag_name().name() == "text-body") else { return Vec::new() };
    let mut blocks = Vec::new();
    for p in body.descendants().filter(|n| n.tag_name().name() == "p") {
        let mut inlines = Vec::new();
        for node in p.descendants() {
            if node.is_text() {
                if let Some(text) = node.text() {
                    super::push_text(&mut inlines, text, &Marks::default());
                }
            } else if node.tag_name().name() == "tab" {
                inlines.push(Inline::Tab);
            } else if node.tag_name().name() == "br" || node.tag_name().name() == "lnbr" {
                inlines.push(Inline::Break);
            }
        }
        blocks.push(Block::Paragraph(Paragraph::styled("p", inlines)));
    }
    blocks
}

fn paragraphs(text: &str) -> Vec<Block> {
    let mut blocks = Vec::new();
    for piece in text.split(['\u{2029}', '\n', '\r']) {
        if piece.contains('\u{c}') {
            for (i, part) in piece.split('\u{c}').enumerate() {
                if i > 0 {
                    blocks.push(Block::PageBreak);
                }
                blocks.push(Block::para("p", &clean(part)));
            }
        } else {
            blocks.push(Block::para("p", &clean(piece)));
        }
    }
    while matches!(blocks.last(), Some(Block::Paragraph(p)) if p.inlines.is_empty()) && blocks.len() > 1 {
        blocks.pop();
    }
    blocks
}

/// Attachment and object markers are not text.
fn clean(text: &str) -> String {
    text.chars().filter(|c| !matches!(*c, '\u{fffc}' | '\u{4}' | '\u{5}' | '\u{e}' | '\u{f}')).collect()
}

/// IWA: chunks of [0x00, 3-byte length] + raw Snappy data, concatenated.
pub fn iwa_decompress(data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 4 <= data.len() {
        if data[i] != 0 {
            return None;
        }
        let len = usize::from(data[i + 1]) | usize::from(data[i + 2]) << 8 | usize::from(data[i + 3]) << 16;
        let chunk = data.get(i + 4..i + 4 + len)?;
        out.extend(snappy(chunk)?);
        i += 4 + len;
    }
    Some(out)
}

fn varint(data: &[u8], i: &mut usize) -> Option<u64> {
    let mut value = 0u64;
    let mut shift = 0;
    loop {
        let byte = *data.get(*i)?;
        *i += 1;
        value |= u64::from(byte & 0x7F) << shift;
        if byte & 0x80 == 0 {
            return Some(value);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

/// Raw Snappy (no framing).
pub fn snappy(data: &[u8]) -> Option<Vec<u8>> {
    let mut i = 0;
    let size = varint(data, &mut i)? as usize;
    let mut out: Vec<u8> = Vec::with_capacity(size.min(64 << 20));
    while i < data.len() {
        let tag = data[i];
        i += 1;
        match tag & 3 {
            0 => {
                let mut len = usize::from(tag >> 2);
                if len >= 60 {
                    let extra = len - 59;
                    len = 0;
                    for k in 0..extra {
                        len |= usize::from(*data.get(i + k)?) << (8 * k);
                    }
                    i += extra;
                }
                len += 1;
                out.extend_from_slice(data.get(i..i + len)?);
                i += len;
            }
            kind => {
                let (len, offset) = match kind {
                    1 => {
                        let len = 4 + usize::from((tag >> 2) & 7);
                        let offset = usize::from(tag >> 5) << 8 | usize::from(*data.get(i)?);
                        i += 1;
                        (len, offset)
                    }
                    2 => {
                        let offset = usize::from(u16::from_le_bytes([*data.get(i)?, *data.get(i + 1)?]));
                        i += 2;
                        (usize::from(tag >> 2) + 1, offset)
                    }
                    _ => {
                        let offset = u32::from_le_bytes(data.get(i..i + 4)?.try_into().ok()?) as usize;
                        i += 4;
                        (usize::from(tag >> 2) + 1, offset)
                    }
                };
                if offset == 0 || offset > out.len() {
                    return None;
                }
                let start = out.len() - offset;
                for k in 0..len {
                    out.push(out[start + k]);
                }
            }
        }
    }
    Some(out)
}

/// One protobuf field: (number, wire type, value or bytes).
enum Field<'a> {
    Varint(u64),
    Bytes(&'a [u8]),
    Other,
}

fn fields(data: &[u8]) -> Vec<(u64, Field<'_>)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let Some(key) = varint(data, &mut i) else { break };
        let (number, wire) = (key >> 3, key & 7);
        let field = match wire {
            0 => match varint(data, &mut i) {
                Some(v) => Field::Varint(v),
                None => break,
            },
            1 => {
                i += 8;
                Field::Other
            }
            2 => {
                let Some(len) = varint(data, &mut i) else { break };
                let Some(slice) = data.get(i..i + len as usize) else { break };
                i += len as usize;
                Field::Bytes(slice)
            }
            5 => {
                i += 4;
                Field::Other
            }
            _ => break,
        };
        out.push((number, field));
    }
    out
}

/// The text of the body storage (TSWP.StorageArchive, type 2001, kind 0 = body).
/// When no storage says it is the body, the longest one is taken.
pub fn body_text(data: &[u8]) -> Option<String> {
    let mut i = 0;
    let mut best: Option<(bool, String)> = None;
    while i < data.len() {
        let len = varint(data, &mut i)? as usize;
        let info = data.get(i..i + len)?;
        i += len;
        for (number, field) in fields(info) {
            let (2, Field::Bytes(message_info)) = (number, field) else { continue };
            let mut kind = 0;
            let mut length = 0;
            for (n, f) in fields(message_info) {
                match (n, f) {
                    (1, Field::Varint(v)) => kind = v,
                    (3, Field::Varint(v)) => length = v as usize,
                    _ => {}
                }
            }
            let payload = data.get(i..i + length)?;
            i += length;
            if kind != 2001 {
                continue;
            }
            let mut storage_kind = 0;
            let mut text = String::new();
            for (n, f) in fields(payload) {
                match (n, f) {
                    (1, Field::Varint(v)) => storage_kind = v,
                    (3, Field::Bytes(b)) => text.push_str(&String::from_utf8_lossy(b)),
                    _ => {}
                }
            }
            let is_body = storage_kind == 0;
            let better = match &best {
                None => true,
                Some((body, current)) => (is_body && !body) || (is_body == *body && text.len() > current.len()),
            };
            if better && !text.trim().is_empty() {
                best = Some((is_body, text));
            }
        }
    }
    best.map(|(_, text)| text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snappy_literals_and_copies() {
        // "abcabcabcd": literal "abc", copy(len 6, offset 3), literal "d".
        let data = [10u8, 2 << 2, b'a', b'b', b'c', 1 | ((6 - 4) << 2), 3, 0, b'd'];
        assert_eq!(snappy(&data).unwrap(), b"abcabcabcd");
    }

    #[test]
    fn storage_archive_text() {
        // ArchiveInfo { message_infos { type 2001, length N } } + StorageArchive { kind 0, text "Hello World" }
        let text = "Hello\u{2029}World".as_bytes();
        let mut payload = vec![0x08, 0x00, 0x1A, text.len() as u8];
        payload.extend_from_slice(text);
        let message_info = [0x08, 0xD1, 0x0F, 0x18, payload.len() as u8];
        let mut info = vec![0x08, 0x01, 0x12, message_info.len() as u8];
        info.extend_from_slice(&message_info);
        let mut data = vec![info.len() as u8];
        data.extend_from_slice(&info);
        data.extend_from_slice(&payload);
        assert_eq!(body_text(&data).unwrap(), "Hello\u{2029}World");
        assert_eq!(paragraphs("Hello\u{2029}World").len(), 2);
    }
}
