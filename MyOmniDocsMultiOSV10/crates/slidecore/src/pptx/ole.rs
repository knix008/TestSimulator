//! Files put on a slide: office files as they are, any other file in a package object.

use crate::util::Result;
use std::io::{Cursor, Read, Write};

const NATIVE: &str = "/\u{1}Ole10Native";

/// The content type and the kind of relationship of a file that goes in as it is.
pub fn office_part(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "xlsx" => ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel.Sheet.12"),
        "docx" => ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word.Document.12"),
        "pptx" => ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "PowerPoint.Show.12"),
        _ => return None,
    })
}

/// A package object around a file.
pub fn wrap(name: &str, data: &[u8]) -> Result<Vec<u8>> {
    let mut body: Vec<u8> = Vec::with_capacity(data.len() + 256);
    let text = |b: &mut Vec<u8>, s: &str| {
        // The label is in the system's code page: letters outside ASCII have no common form there.
        b.extend(s.chars().map(|c| if c.is_ascii() { c as u8 } else { b'_' }));
        b.push(0);
    };
    body.extend(2u16.to_le_bytes());
    text(&mut body, name);
    text(&mut body, name);
    body.extend(0x0003_0000u32.to_le_bytes());
    body.extend((name.chars().count() as u32 + 1).to_le_bytes());
    text(&mut body, name);
    body.extend((data.len() as u32).to_le_bytes());
    body.extend(data);
    // The names again, as they are (UTF-16).
    for _ in 0..3 {
        let wide: Vec<u16> = name.encode_utf16().collect();
        body.extend((wide.len() as u32).to_le_bytes());
        body.extend(wide.iter().flat_map(|c| c.to_le_bytes()));
    }
    let mut c = cfb::CompoundFile::create(Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    let mut s = c.create_stream(NATIVE).map_err(|e| e.to_string())?;
    s.write_all(&(body.len() as u32).to_le_bytes()).and_then(|()| s.write_all(&body)).map_err(|e| e.to_string())?;
    drop(s);
    // The class of packages.
    let id = [0x0C, 0x00, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46];
    let hex = |r: std::ops::Range<usize>| id[r].iter().map(|b| format!("{b:02x}")).collect::<String>();
    if let Ok(clsid) = format!("0003000c-{}-{}-{}-{}", hex(4..6), hex(6..8), hex(8..10), hex(10..16)).parse() {
        c.set_storage_clsid("/", clsid).map_err(|e| e.to_string())?;
    }
    c.flush().map_err(|e| e.to_string())?;
    Ok(c.into_inner().into_inner())
}

/// The file inside a package object: its name and its bytes.
pub fn unwrap(bytes: &[u8]) -> Option<(String, Vec<u8>)> {
    let mut c = cfb::CompoundFile::open(Cursor::new(bytes)).ok()?;
    let mut b = Vec::new();
    c.open_stream(NATIVE).ok()?.read_to_end(&mut b).ok()?;
    let mut at = 6;
    let text = |at: &mut usize| -> Option<String> {
        let end = b[*at..].iter().position(|c| *c == 0)? + *at;
        let s = String::from_utf8_lossy(&b[*at..end]).to_string();
        *at = end + 1;
        Some(s)
    };
    let label = text(&mut at)?;
    text(&mut at)?;
    at += 4;
    let n32 = |at: usize| Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize);
    at += 4 + n32(at)?;
    let len = n32(at)?;
    let data = b.get(at + 4..at + 4 + len)?.to_vec();
    // The last of the wide names is the label.
    let mut wide = None;
    let mut w = at + 4 + len;
    while let Some(n) = n32(w) {
        let Some(s) = b.get(w + 4..w + 4 + n * 2) else { break };
        wide = Some(String::from_utf16_lossy(&s.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()));
        w += 4 + n * 2;
    }
    let name = wide.filter(|w| !w.is_empty()).unwrap_or(label);
    Some((name.rsplit(['/', '\\']).next().unwrap_or("").to_string(), data))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_file_comes_back_out_of_its_package() {
        let b = super::wrap("보고서.txt", b"hello").unwrap();
        assert_eq!(super::unwrap(&b), Some(("보고서.txt".to_string(), b"hello".to_vec())));
    }
}
