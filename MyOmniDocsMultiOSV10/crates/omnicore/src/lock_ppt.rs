//! Old .ppt presentations with a password: opened, and written with the strongest way the format has (RC4 with
//! 128-bit keys out of SHA-1; weaker than the newer formats, which the page says). Every object of the stream is
//! encrypted with a key of its own number; the pictures with key 0, field by field.

use crate::lock_parts::{rc4, sha1, XlsKey, NO_PASSWORD};
use docscore::crypt::{random_bytes, NEED_PASSWORD, WRONG_PASSWORD};
use std::io::{Cursor, Read, Write};

const USER_EDIT: u16 = 0x0FF5;
const PERSIST_DIRECTORY: u16 = 0x1772;
const CRYPT_SESSION: u16 = 0x2F14;
/// "Current User": the stream that says where the last edit is, and whether the file is encrypted.
const TOKEN_OPEN: u32 = 0xE391_C05F;
const TOKEN_LOCKED: u32 = 0xF3D1_C4DF;
const MAIN: &str = "/PowerPoint Document";
/// What this program keeps beside the records (slidecore::keep): encrypted too, with a key no object has.
const KEPT: &str = "/MyOmniDocs Deck";
const KEPT_BLOCK: u32 = 0xFFFF_FFF0;

type Res<T> = Result<T, String>;

fn u16_at(d: &[u8], i: usize) -> u16 {
    d.get(i..i.saturating_add(2)).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}

fn u32_at(d: &[u8], i: usize) -> u32 {
    d.get(i..i.saturating_add(4)).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// The body of the record at `at`, if it is of this kind.
fn record(d: &[u8], at: usize, kind: u16) -> Option<&[u8]> {
    let body = at.checked_add(8)?;
    (u16_at(d, at.checked_add(2)?) == kind).then(|| d.get(body..body.checked_add(u32_at(d, at + 4) as usize)?)).flatten()
}

/// The objects of the stream: (number, place); later edits come first. The last one names the encryption.
fn objects(doc: &[u8], mut edit: usize) -> (Vec<(u32, usize)>, u32) {
    let (mut list, mut session, mut first) = (Vec::new(), 0, true);
    for _ in 0..1000 {
        let Some(e) = record(doc, edit, USER_EDIT) else { break };
        if std::mem::take(&mut first) && e.len() >= 32 {
            session = u32_at(e, 28);
        }
        let dir = record(doc, u32_at(e, 12) as usize, PERSIST_DIRECTORY).unwrap_or(&[]);
        let mut i = 0;
        while i + 4 <= dir.len() {
            let head = u32_at(dir, i);
            i += 4;
            for k in 0..head >> 20 {
                if i + 4 > dir.len() {
                    break;
                }
                list.push(((head & 0xF_FFFF) + k, u32_at(dir, i) as usize));
                i += 4;
            }
        }
        let last = u32_at(e, 8) as usize;
        if last == 0 || last == edit {
            break;
        }
        edit = last;
    }
    (list, session)
}

/// Decrypts (or encrypts) `n` bytes at `at` and moves on.
fn pass(d: &mut [u8], at: &mut usize, n: usize, key: &[u8]) {
    let from = (*at).min(d.len());
    let to = from.saturating_add(n).min(d.len());
    rc4(key, &mut d[from..to]);
    *at = to;
}

/// One picture record of the pictures stream: each of its fields begins the key stream anew. `reading`: the
/// heads are encrypted now (else they are about to be).
fn picture(d: &mut [u8], mut at: usize, key: &[u8], reading: bool) -> usize {
    let plain = d.get(at..(at + 8).min(d.len())).map(<[u8]>::to_vec).unwrap_or_default();
    pass(d, &mut at, 8, key);
    let head = if reading { d[at.saturating_sub(8)..at].to_vec() } else { plain };
    let (inst, kind, len) = (u16_at(&head, 0) >> 4, u16_at(&head, 2), u32_at(&head, 4) as usize);
    let end = at.saturating_add(len).min(d.len());
    let ids = if matches!(inst, 0x217 | 0x3D5 | 0x46B | 0x543 | 0x6E1 | 0x6E3 | 0x6E5 | 0x7A9) { 2 } else { 1 };
    for _ in 0..ids {
        pass(d, &mut at, 16, key);
    }
    // Metafiles say their size and how they are packed, the others one byte.
    pass(d, &mut at, if matches!(kind, 0xF01A..=0xF01C) { 34 } else { 1 }, key);
    let rest = end.saturating_sub(at);
    pass(d, &mut at, rest, key);
    end.max(at)
}

/// A .ppt in the clear (None: not one, or it has no password).
pub fn open_ppt(bytes: &[u8], password: &str) -> Res<Option<Vec<u8>>> {
    let Ok(mut file) = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())) else { return Ok(None) };
    let Some(name) = file.read_root_storage().find(|e| e.is_stream() && e.name().ends_with(" Document") && e.name() != "WordDocument").map(|e| e.path().to_path_buf()) else { return Ok(None) };
    let mut read = |path: &std::path::Path| -> Vec<u8> {
        let mut d = Vec::new();
        let _ = file.open_stream(path).and_then(|mut s| s.read_to_end(&mut d));
        d
    };
    let mut doc = read(&name);
    let mut user = read("/Current User".as_ref());
    let mut pictures = read("/Pictures".as_ref());
    let (list, session) = objects(&doc, u32_at(&user, 16) as usize);
    let Some(session_at) = list.iter().find(|o| o.0 == session && session != 0).map(|o| o.1) else { return Ok(None) };
    let Some(info) = record(&doc, session_at, CRYPT_SESSION) else { return Ok(None) };
    // It says what a workbook's record says, without the kind before it.
    let how = [&[1, 0], info].concat();
    let key = match XlsKey::of(&how, if password.is_empty() { NO_PASSWORD } else { password })? {
        Some(k) => k,
        None => return Err(if password.is_empty() { NEED_PASSWORD } else { WRONG_PASSWORD }.into()),
    };
    let mut done = std::collections::HashSet::new();
    for (id, place) in list {
        if id == session || place >= doc.len() || !done.insert(place) {
            continue;
        }
        let key = key.block(id);
        let mut head = doc[place..(place + 8).min(doc.len())].to_vec();
        rc4(&key, &mut head);
        let mut from = place;
        pass(&mut doc, &mut from, 8 + u32_at(&head, 4) as usize, &key);
    }
    let zero = key.block(0);
    let mut at = 0;
    while at + 8 < pictures.len() {
        at = picture(&mut pictures, at, &zero, true);
    }
    let mut kept = read(KEPT.as_ref());
    if !kept.starts_with(b"{") {
        rc4(&key.block(KEPT_BLOCK), &mut kept);
    }
    // Nothing is encrypted any more: the session becomes a record nobody knows.
    doc[session_at + 2..session_at + 4].copy_from_slice(&0x0FFFu16.to_le_bytes());
    if let Some(token) = user.get_mut(12..16) {
        token.copy_from_slice(&TOKEN_OPEN.to_le_bytes());
    }
    for (path, data) in [(name.as_path(), &doc), ("/Current User".as_ref(), &user), ("/Pictures".as_ref(), &pictures), (KEPT.as_ref(), &kept)] {
        if !data.is_empty() {
            file.open_stream(path).and_then(|mut s| s.write_all(data)).map_err(|e| e.to_string())?;
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    Ok(Some(file.into_inner().into_inner()))
}

/// A plain .ppt of this program with a password.
pub fn lock_ppt(bytes: &[u8], password: &str) -> Res<Vec<u8>> {
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).map_err(|e| e.to_string())?;
    let mut read = |name: &str| -> Vec<u8> {
        let mut d = Vec::new();
        let _ = file.open_stream(name).and_then(|mut s| s.read_to_end(&mut d));
        d
    };
    let (mut doc, mut user, mut pictures, mut kept) = (read(MAIN), read("/Current User"), read("/Pictures"), read(KEPT));
    let edit_at = u32_at(&user, 16) as usize;
    let (list, _) = objects(&doc, edit_at);
    let old = record(&doc, edit_at, USER_EDIT).filter(|e| e.len() >= 28).ok_or("not a presentation that can be locked")?[..28].to_vec();
    if u32_at(&old, 8) != 0 || list.is_empty() {
        return Err("not a presentation that can be locked".into());
    }

    // The session: how it is encrypted, the salt, and a verifier with its hash under key 0.
    let pw: Vec<u8> = password.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let random = random_bytes(&[&pw[..], &sha1(&[&doc])].concat(), 32);
    let (salt, verifier) = random.split_at(16);
    let key = XlsKey::sha(sha1(&[salt, &pw]), 128);
    let provider: Vec<u8> = "Microsoft Enhanced Cryptographic Provider v1.0\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut info: Vec<u8> = [2u16, 2].iter().flat_map(|v| v.to_le_bytes()).collect();
    // (Flags: the system's cryptography, document properties not encrypted: there are none.)
    [0xC, 32 + provider.len() as u32, 0xC, 0, 0x6801, 0x8004, 128, 1, 0, 0].iter().for_each(|v: &u32| info.extend(v.to_le_bytes()));
    info.extend(provider);
    info.extend(16u32.to_le_bytes());
    let mut check = [verifier, &sha1(&[verifier])].concat();
    rc4(&key.block(0), &mut check);
    info.extend(salt);
    info.extend(&check[..16]);
    info.extend(20u32.to_le_bytes());
    info.extend(&check[16..]);

    let end = list.iter().map(|o| o.1 + 8 + u32_at(&doc, o.1 + 4) as usize).max().unwrap_or(0).min(doc.len());
    for (id, place) in &list {
        let mut at = *place;
        let n = 8 + u32_at(&doc, at + 4) as usize;
        pass(&mut doc, &mut at, n, &key.block(*id));
    }
    let mut at = 0;
    while at + 8 < pictures.len() {
        at = picture(&mut pictures, at, &key.block(0), false);
    }
    rc4(&key.block(KEPT_BLOCK), &mut kept);
    // The objects, then the session, the directory with it, and the one edit that names it.
    doc.truncate(end);
    let id = list.iter().map(|o| o.0).max().unwrap_or(0) + 1;
    let rec = |kind: u16, ver: u16, body: &[u8]| [&ver.to_le_bytes()[..], &kind.to_le_bytes(), &(body.len() as u32).to_le_bytes(), body].concat();
    let session_at = doc.len() as u32;
    doc.extend(rec(CRYPT_SESSION, 0x000F, &info));
    let dir_at = doc.len() as u32;
    let mut places: Vec<(u32, u32)> = list.iter().map(|o| (o.0, o.1 as u32)).chain([(id, session_at)]).collect();
    places.sort_unstable();
    let mut dir = Vec::new();
    let mut i = 0;
    while i < places.len() {
        let run = (1..4095).take_while(|k| places.get(i + k).is_some_and(|p| p.0 == places[i].0 + *k as u32)).count() + 1;
        dir.extend((places[i].0 | (run as u32) << 20).to_le_bytes());
        places[i..i + run].iter().for_each(|p| dir.extend(p.1.to_le_bytes()));
        i += run;
    }
    doc.extend(rec(PERSIST_DIRECTORY, 0, &dir));
    let edit_at = doc.len() as u32;
    let mut edit = [&old[..], &id.to_le_bytes()].concat();
    edit[12..16].copy_from_slice(&dir_at.to_le_bytes());
    edit[20..24].copy_from_slice(&id.to_le_bytes());
    doc.extend(rec(USER_EDIT, 0, &edit));
    user[12..16].copy_from_slice(&TOKEN_LOCKED.to_le_bytes());
    user[16..20].copy_from_slice(&edit_at.to_le_bytes());
    // A new file: nothing in the clear stays behind in unused parts of it.
    let mut clean = cfb::CompoundFile::create(Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    for (name, data) in [(MAIN, &doc), ("/Current User", &user), ("/Pictures", &pictures), (KEPT, &kept)] {
        if !data.is_empty() {
            clean.create_stream(name).and_then(|mut s| s.write_all(data)).map_err(|e| e.to_string())?;
        }
    }
    clean.flush().map_err(|e| e.to_string())?;
    Ok(clean.into_inner().into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use serde_json::json;

    /// Our own .ppt locked here, the way the format says it, opens again.
    #[test]
    fn an_old_presentation_with_a_password() {
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let mut pres = crate::call("slide.new", &json!({ "lang": "en" })).unwrap();
        pres["slides"][0]["elements"] = json!([
            { "id": "a", "type": "text", "x": 10, "y": 10, "w": 300, "h": 100, "text": { "paragraphs": [{ "runs": [{ "text": "secret" }] }] } },
            { "id": "b", "type": "image", "x": 10, "y": 200, "w": 100, "h": 100, "src": png }
        ]);
        let plain = crate::call("slide.export", &json!({ "pres": pres, "format": "ppt" })).unwrap();
        let plain = STANDARD.decode(plain.as_str().unwrap()).unwrap();
        assert!(open_ppt(&plain, "").unwrap().is_none());

        let locked = lock_ppt(&plain, "비밀 1").unwrap();
        for text in ["secret", "MyOmniDocs-"] {
            let wide: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
            assert!(!locked.windows(wide.len()).any(|w| w == wide) && !locked.windows(text.len()).any(|w| w == text.as_bytes()), "{text} is in the clear");
        }

        let unlock = |password: &str| crate::call("pkg.unlock", &json!({ "data": STANDARD.encode(&locked), "password": password }));
        assert_eq!(unlock("").unwrap_err(), NEED_PASSWORD);
        assert_eq!(unlock("no").unwrap_err(), WRONG_PASSWORD);
        let open = unlock("비밀 1").unwrap();
        let open_bytes = STANDARD.decode(open.as_str().unwrap()).unwrap();
        // What is kept beside the records is there again, too.
        assert_eq!(slidecore::import("a.ppt", &open_bytes).unwrap().slides[0].id, pres["slides"][0]["id"].as_str().unwrap());
        let back = slidecore::import_native("a.ppt", &open_bytes).unwrap();
        assert_eq!(back.slides[0].elements[0].plain_text(), "secret");
        assert_eq!(back.slides[0].elements[1].src.as_deref(), Some(png));
        assert_eq!(crate::call("pkg.unlock", &json!({ "data": open })).unwrap(), open);
    }
}
