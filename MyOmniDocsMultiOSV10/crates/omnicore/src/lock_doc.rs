//! Old .doc documents with a password (MS-DOC 2.2.6.2, MS-OFFCRYPTO RC4): opened with the RC4 the format has
//! (the older RC4 with MD5, or RC4 CryptoAPI), and written with RC4 CryptoAPI and 128-bit keys out of SHA-1, the
//! strongest way the format knows (weaker than the newer formats, which the page says).
//!
//! The table stream begins with the encryption header (as long as the FIB's lKey says); the WordDocument
//! stream, the table stream and the Data stream are encrypted in blocks of 512 bytes from their start, all
//! but the first 68 bytes of the FIB and the header itself, which stay as they are.

use crate::lock_parts::{rc4, session, XlsKey};
use docscore::crypt::{NEED_PASSWORD, WRONG_PASSWORD};
use std::io::{Cursor, Read, Write};

type Res<T> = Result<T, String>;

const BLOCK: usize = 512;
const FIB_CLEAR: usize = 68;
const ENCRYPTED: u16 = 0x0100;
const OBFUSCATED: u16 = 0x8000;
const TABLE_ONE: u16 = 0x0200;

fn text(e: std::io::Error) -> String {
    e.to_string()
}

fn u16_at(d: &[u8], i: usize) -> u16 {
    d.get(i..i + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}

fn u32_at(d: &[u8], i: usize) -> usize {
    d.get(i..i + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
}

fn read(file: &mut cfb::CompoundFile<Cursor<Vec<u8>>>, path: &str) -> Option<Vec<u8>> {
    let mut d = Vec::new();
    file.open_stream(path).ok()?.read_to_end(&mut d).ok()?;
    Some(d)
}

fn put(file: &mut cfb::CompoundFile<Cursor<Vec<u8>>>, path: &str, data: &[u8]) -> Res<()> {
    file.create_stream(path).and_then(|mut s| s.write_all(data)).map_err(text)
}

/// Encrypts (or decrypts: RC4 is its own inverse) a stream from its start, block by block.
fn crypt(data: &mut [u8], key: &XlsKey) {
    for (n, block) in data.chunks_mut(BLOCK).enumerate() {
        rc4(&key.block(n as u32), block);
    }
}

fn table_name(word: &[u8]) -> &'static str {
    if u16_at(word, 0x0A) & TABLE_ONE != 0 { "/1Table" } else { "/0Table" }
}

pub fn is_doc(bytes: &[u8]) -> bool {
    cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).is_ok_and(|f| f.is_stream("/WordDocument"))
}

/// The document opened with `password` (None: not a document with one).
pub fn open_doc(bytes: &[u8], password: &str) -> Res<Option<Vec<u8>>> {
    let Ok(mut file) = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())) else { return Ok(None) };
    let Some(mut word) = read(&mut file, "/WordDocument") else { return Ok(None) };
    let flags = u16_at(&word, 0x0A);
    if flags & ENCRYPTED == 0 {
        return Ok(None);
    }
    if flags & OBFUSCATED != 0 {
        return Err("this kind of encryption cannot be opened".into());
    }
    if password.is_empty() {
        return Err(NEED_PASSWORD.into());
    }
    let table_path = table_name(&word);
    let mut table = read(&mut file, table_path).ok_or("the document is damaged")?;
    let header = u32_at(&word, 0x0E).min(table.len());
    // (The workbook's FILEPASS record, which the key reader takes, begins with the kind of encryption: RC4.)
    let record = [&[1u8, 0][..], &table[..header]].concat();
    let key = XlsKey::of(&record, password)?.ok_or_else(|| WRONG_PASSWORD.to_string())?;
    let clear: Vec<u8> = word[..FIB_CLEAR.min(word.len())].to_vec();
    crypt(&mut word, &key);
    word[..clear.len()].copy_from_slice(&clear);
    // Opened: no longer encrypted, and without the header.
    let flags = u16_at(&word, 0x0A) & !ENCRYPTED;
    word[0x0A..0x0C].copy_from_slice(&flags.to_le_bytes());
    word[0x0E..0x12].copy_from_slice(&0u32.to_le_bytes());
    let head: Vec<u8> = table[..header].to_vec();
    crypt(&mut table, &key);
    // (What follows the header is where it was: the FIB points into the table stream by offsets.)
    table[..header].copy_from_slice(&vec![0; head.len()]);
    put(&mut file, "/WordDocument", &word)?;
    put(&mut file, table_path, &table)?;
    if let Some(mut data) = read(&mut file, "/Data") {
        crypt(&mut data, &key);
        put(&mut file, "/Data", &data)?;
    }
    file.flush().map_err(text)?;
    Ok(Some(file.into_inner().into_inner()))
}

/// The document locked with `password`.
pub fn lock_doc(bytes: &[u8], password: &str) -> Res<Vec<u8>> {
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).map_err(text)?;
    let mut word = read(&mut file, "/WordDocument").ok_or("not a document")?;
    if word.len() < FIB_CLEAR || u16_at(&word, 0x0A) & ENCRYPTED != 0 {
        return Err("the document is damaged or locked already".into());
    }
    let table_path = table_name(&word);
    let mut table = read(&mut file, table_path).ok_or("the document is damaged")?;
    let (key, header) = session(password, &crate::lock_parts::sha1(&[&word]), 4);
    // The header goes in front of the table stream's own first bytes, which the FIB points past: those
    // are kept in place, so the table must already begin with room for it (the writer leaves none), or
    // everything in it moves on by the header's length.
    let room = header.len();
    let mut moved = header.clone();
    moved.extend_from_slice(&table);
    shift_table(&mut word, room as u32);
    let flags = u16_at(&word, 0x0A) | ENCRYPTED;
    word[0x0A..0x0C].copy_from_slice(&flags.to_le_bytes());
    word[0x0E..0x12].copy_from_slice(&(room as u32).to_le_bytes());
    table = moved;
    let clear: Vec<u8> = word[..FIB_CLEAR].to_vec();
    crypt(&mut word, &key);
    word[..FIB_CLEAR].copy_from_slice(&clear);
    crypt(&mut table, &key);
    table[..room].copy_from_slice(&header);
    put(&mut file, "/WordDocument", &word)?;
    put(&mut file, table_path, &table)?;
    if let Some(mut data) = read(&mut file, "/Data") {
        crypt(&mut data, &key);
        put(&mut file, "/Data", &data)?;
    }
    file.flush().map_err(text)?;
    Ok(file.into_inner().into_inner())
}

/// Moves every place the FIB gives in the table stream on by `by` bytes (its fc/lcb pairs: fc first).
fn shift_table(word: &mut [u8], by: u32) {
    // FibBase (32) · csw · FibRgW97 (csw words) · cslw · FibRgLw97 (cslw longs) · cbRgFcLcb · the pairs.
    let at = 32 + 2 + u16_at(word, 32) as usize * 2;
    let at = at + 2 + u16_at(word, at) as usize * 4;
    let pairs = u16_at(word, at) as usize;
    for i in 0..pairs {
        let p = at + 2 + i * 8;
        let (fc, lcb) = (u32_at(word, p), u32_at(word, p + 4));
        if lcb > 0 && p + 4 <= word.len() {
            word[p..p + 4].copy_from_slice(&((fc as u32) + by).to_le_bytes());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Vec<u8> {
        let model: docscore::model::Document = serde_json::from_value(serde_json::json!({ "blocks": [{ "type": "paragraph", "inlines": [{ "type": "text", "text": "a secret line" }] }] })).unwrap();
        docscore::export(&model, "doc").unwrap()
    }

    #[test]
    fn a_locked_document_opens_with_its_password_only() {
        let plain = doc();
        let locked = lock_doc(&plain, "pass").unwrap();
        assert!(!String::from_utf8_lossy(&locked).contains("secret"));
        assert!(docscore::import("a.doc", &locked).is_err());
        assert_eq!(open_doc(&locked, "").unwrap_err(), NEED_PASSWORD);
        assert_eq!(open_doc(&locked, "nope").unwrap_err(), WRONG_PASSWORD);
        let open = open_doc(&locked, "pass").unwrap().unwrap();
        let back = docscore::import("a.doc", &open).unwrap();
        assert!(serde_json::to_string(&back).unwrap().contains("a secret line"));
        assert!(open_doc(&plain, "pass").unwrap().is_none());
        // As the page opens it: asked for the password, then read with it; and locked by pkg.lock on saving.
        use base64::Engine as _;
        let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        let ask = crate::call("import", &serde_json::json!({ "name": "a.doc", "data": b64(&locked) })).unwrap_err();
        assert!(ask.contains(NEED_PASSWORD), "{ask}");
        let model = crate::call("import", &serde_json::json!({ "name": "a.doc", "data": b64(&locked), "password": "pass" })).unwrap();
        assert!(model.to_string().contains("a secret line"));
        let by_page = crate::call("pkg.lock", &serde_json::json!({ "data": b64(&plain), "password": "pass" })).unwrap();
        let by_page = base64::engine::general_purpose::STANDARD.decode(by_page.as_str().unwrap()).unwrap();
        assert!(open_doc(&by_page, "pass").unwrap().is_some());
        if let Ok(out) = std::env::var("LOCKED_DOC_OUT") {
            std::fs::write(out, &locked).unwrap();
        }
    }
}
