//! The keys of old .xls workbooks (RC4, or the older XOR) and presentations, and the passing over the records of a
//! stream; lock_xls.rs and lock_ppt.rs have the files. The parts of an OpenDocument package are opened and locked by docscore::crypt_odf.

use docscore::crypt::random_bytes;
pub use docscore::crypt_odf::{lock_odf, open_odf};
use old::md5;
pub(crate) use old::rc4;
use sha1::{Digest, Sha1};

/// MD5 and RC4 as the old workbooks use them.
mod old {
    use md5::{Digest, Md5};

    pub fn md5(parts: &[&[u8]]) -> Vec<u8> {
        let mut h = Md5::new();
        parts.iter().for_each(|p| h.update(p));
        h.finalize().to_vec()
    }

    pub fn rc4(key: &[u8], data: &mut [u8]) {
        let mut s: Vec<u8> = (0..=255).collect();
        let mut j = 0u8;
        for i in 0..256 {
            j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
            s.swap(i, j as usize);
        }
        let (mut i, mut j) = (0u8, 0u8);
        for b in data {
            i = i.wrapping_add(1);
            j = j.wrapping_add(s[i as usize]);
            s.swap(i as usize, j as usize);
            *b ^= s[s[i as usize].wrapping_add(s[j as usize]) as usize];
        }
    }
}

type Res<T> = Result<T, String>;

/// Workbooks with a protected structure are encrypted with this one unless another was given.
pub(crate) const NO_PASSWORD: &str = "VelvetSweatshop";
const OTHER_KIND: &str = "this kind of encryption cannot be opened";
const BLOCK: usize = 1024;

pub(crate) fn sha1(parts: &[&[u8]]) -> Vec<u8> {
    let mut h = Sha1::new();
    parts.iter().for_each(|p| h.update(p));
    h.finalize().to_vec()
}

// ───────────────────────── .xls

/// The key of each 1,024 bytes of the workbook stream.
pub(crate) struct XlsKey {
    base: Vec<u8>,
    bits: usize,
    sha: bool,
}

impl XlsKey {
    pub(crate) fn sha(base: Vec<u8>, bits: usize) -> XlsKey {
        XlsKey { base, bits, sha: true }
    }

    /// What the FILEPASS record says with `password`; None when the password is another one.
    pub(crate) fn of(record: &[u8], password: &str) -> Res<Option<XlsKey>> {
        let pw: Vec<u8> = password.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let u16_at = |i: usize| record.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
        let u32_at = |i: usize| record.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
        let part = |i: usize, n: usize| record.get(i..i + n).ok_or_else(|| "the file is damaged".to_string());
        match (u16_at(0), u16_at(2), u16_at(4)) {
            (Some(1), Some(1), Some(1)) => {
                let (salt, verifier) = (part(6, 16)?, part(22, 32)?);
                let first = md5(&[&pw]);
                let round: Vec<u8> = [&first[..5], salt].concat().repeat(16);
                let key = XlsKey { base: md5(&[&round])[..5].to_vec(), bits: 128, sha: false };
                let mut v = verifier.to_vec();
                rc4(&key.block(0), &mut v);
                Ok((md5(&[&v[..16]]) == v[16..]).then_some(key))
            }
            (Some(1), Some(2..=4), Some(2)) => {
                let header = u32_at(10).ok_or("the file is damaged")?;
                let (algorithm, bits) = (u32_at(14 + 8).unwrap_or(0), u32_at(14 + 16).unwrap_or(0));
                if algorithm != 0x6801 {
                    return Err(OTHER_KIND.into());
                }
                let at = 14 + header;
                let (salt, verifier, hash) = (part(at + 4, 16)?, part(at + 20, 16)?, part(at + 40, 20)?);
                let key = XlsKey { base: sha1(&[salt, &pw]), bits: if bits == 0 { 40 } else { bits }, sha: true };
                let mut v = [verifier, hash].concat();
                rc4(&key.block(0), &mut v);
                Ok((sha1(&[&v[..16]]) == v[16..]).then_some(key))
            }
            _ => Err(OTHER_KIND.into()),
        }
    }

    pub(crate) fn block(&self, n: u32) -> Vec<u8> {
        if !self.sha {
            return md5(&[&self.base, &n.to_le_bytes()]);
        }
        let mut k = sha1(&[&self.base, &n.to_le_bytes()]);
        k.truncate((self.bits / 8).min(20));
        if self.bits == 40 {
            k.resize(16, 0);
        }
        k
    }
}

pub(crate) fn filepass(stream: &[u8]) -> Option<(usize, usize)> {
    let mut at = 0;
    // It stands right after BOF; a few records may come between.
    for _ in 0..8 {
        let head = stream.get(at..at + 4)?;
        let (id, len) = (u16::from_le_bytes([head[0], head[1]]), u16::from_le_bytes([head[2], head[3]]) as usize);
        if id == 0x002F {
            return (at + 4 + len <= stream.len()).then_some((at, len));
        }
        at += 4 + len;
    }
    None
}

/// Goes over the records: the place of the data, its length, where the encrypted part begins, and the data.
/// Record heads and some records were never encrypted.
pub(crate) fn records(stream: &mut [u8], mut each: impl FnMut(usize, usize, usize, &mut [u8])) {
    let mut at = 0;
    while at + 4 <= stream.len() {
        let id = u16::from_le_bytes([stream[at], stream[at + 1]]);
        let len = u16::from_le_bytes([stream[at + 2], stream[at + 3]]) as usize;
        let end = (at + 4 + len).min(stream.len());
        match id {
            // BOF, FILEPASS, INTERFACEHDR, RRDINFO, RRDHEAD, USREXCL, FILELOCK
            0x0809 | 0x002F | 0x00E1 | 0x0196 | 0x0138 | 0x0194 | 0x0195 => {}
            // BOUNDSHEET: where the sheet begins
            _ => each(at + 4, len, if id == 0x0085 { 4 } else { 0 }, &mut stream[at + 4..end]),
        }
        at = end;
    }
}

/// The stream in the clear; what was never encrypted counts in the key stream all the same.
pub(crate) fn open_stream(stream: &mut [u8], key: &XlsKey) {
    let mut pad = vec![0u8; stream.len()];
    pad.chunks_mut(BLOCK).enumerate().for_each(|(n, b)| rc4(&key.block(n as u32), b));
    records(stream, |start, _, from, data| (from..data.len()).for_each(|i| data[i] ^= pad[start + i]));
}

/// The bytes of a password as the XOR kind takes them: the low half of each letter, at most 15.
fn ansi(password: &str) -> Vec<u8> {
    password.encode_utf16().take(15).map(|u| if u & 0xFF == 0 { (u >> 8) as u8 } else { u as u8 }).collect()
}

fn xor_verifier(word: &[u8]) -> u16 {
    let turned = |v: u16| ((v >> 14) & 1) | ((v << 1) & 0x7FFF);
    let v = word.iter().rev().fold(0u16, |v, b| turned(v) ^ *b as u16);
    turned(v) ^ word.len() as u16 ^ 0xCE4B
}

/// The 16 bytes over the stream (`record`: what FILEPASS says); None when the password is another one.
pub(crate) fn xor_key(record: &[u8], password: &str) -> Res<Option<[u8; 16]>> {
    const FILL: [u8; 16] = [0xBB, 0xFF, 0xFF, 0xBA, 0xFF, 0xFF, 0xB9, 0x80, 0x00, 0xBE, 0x0F, 0x00, 0xBF, 0x0F, 0x00, 0x00];
    // Workbooks of version 5 have the key and the verifier only.
    let &[k0, k1, v0, v1] = &record[record.len().saturating_sub(4)..] else { return Err("the file is damaged".into()) };
    let word = ansi(password);
    if word.is_empty() || xor_verifier(&word) != u16::from_le_bytes([v0, v1]) {
        return Ok(None);
    }
    let mut key = [0u8; 16];
    key.iter_mut().zip(word.iter().chain(&FILL)).enumerate().for_each(|(i, (k, b))| *k = (b ^ [k0, k1][i % 2]).rotate_left(2));
    Ok(Some(key))
}

/// What says how a file is encrypted (version, flags, the provider, the salt, and a verifier with its hash under
/// key 0), and its key: RC4 with 128 bits out of SHA-1.
pub(crate) fn session(password: &str, seed: &[u8], flags: u32) -> (XlsKey, Vec<u8>) {
    let pw: Vec<u8> = password.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let random = random_bytes(&[&pw[..], seed].concat(), 32);
    let (salt, verifier) = random.split_at(16);
    let key = XlsKey::sha(sha1(&[salt, &pw]), 128);
    let provider: Vec<u8> = "Microsoft Enhanced Cryptographic Provider v1.0\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut info: Vec<u8> = [2u16, 2].iter().flat_map(|v| v.to_le_bytes()).collect();
    [flags, 32 + provider.len() as u32, flags, 0, 0x6801, 0x8004, 128, 1, 0, 0].iter().for_each(|v: &u32| info.extend(v.to_le_bytes()));
    info.extend(provider);
    info.extend(16u32.to_le_bytes());
    let mut check = [verifier, &sha1(&[verifier])].concat();
    rc4(&key.block(0), &mut check);
    info.extend(salt);
    info.extend(&check[..16]);
    info.extend(20u32.to_le_bytes());
    info.extend(&check[16..]);
    (key, info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lock_xls::{lock_xls, open_xls};
    use base64::Engine as _;
    use docscore::crypt::{NEED_PASSWORD, WRONG_PASSWORD};
    use serde_json::json;
    use std::io::{Cursor, Read, Write};

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len() / 2).map(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap()).collect()
    }

    fn book(format: &str) -> Vec<u8> {
        let b = crate::call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let rows: Vec<Vec<String>> = (0..200).map(|r| vec![format!("secret {r}"), format!("{}", r * 3)]).collect();
        crate::call("sheet.apply", &json!({ "id": b["id"], "ops": [{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": rows }] })).unwrap();
        let data = crate::call("sheet.save", &json!({ "id": b["id"], "format": format })).unwrap();
        base64::engine::general_purpose::STANDARD.decode(data.as_str().unwrap()).unwrap()
    }

    fn cell(bytes: &[u8], name: &str) -> String {
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let b = crate::call("sheet.open", &json!({ "name": name, "data": data })).unwrap();
        let cells = b["sheets"][0]["cells"].as_array().unwrap();
        cells.iter().find(|c| c["r"] == 199 && c["c"] == 1).unwrap()["d"].as_str().unwrap().to_string()
    }

    /// Published examples of both kinds (password "hashcat") made by another program.
    #[test]
    fn known_passwords() {
        let old = [&hex("010001000100")[..], &hex("04477077758555626246182730342136"), &hex("b1b72ff351e41a7c68f6b45c4e938bd6"), &hex("0d95331895e99f73ef8b6fbc4a78ac1a")].concat();
        assert!(XlsKey::of(&old, "hashcat").unwrap().is_some());
        assert!(XlsKey::of(&old, "other").unwrap().is_none());
        let header = [0u32, 0, 0x6801, 0x8004, 40, 1, 0, 0];
        let mut new = hex("0100020002000000000020000000");
        header.iter().for_each(|v| new.extend(v.to_le_bytes()));
        new.extend(16u32.to_le_bytes());
        new.extend(hex("83328705222323020515404251156288"));
        new.extend(hex("2855956a165ff6511bc7f4cd77b9e101"));
        new.extend(20u32.to_le_bytes());
        new.extend(hex("941861655e73a09c40f7b1e9dfd0c256ed285acd"));
        assert!(XlsKey::of(&new, "hashcat").unwrap().is_some());
        assert!(XlsKey::of(&new, "other").unwrap().is_none());
    }

    /// Our own .xls locked here, the way the format says it, opens again.
    #[test]
    fn an_old_workbook_with_a_password() {
        let plain = book("xls");
        assert!(open_xls(&plain, "").unwrap().is_none());
        for new_kind in [false, true] {
            let pw: Vec<u8> = "비밀 1".encode_utf16().flat_map(u16::to_le_bytes).collect();
            let salt = [7u8; 16];
            let (key, mut record) = if new_kind {
                let mut r = hex("0100020002000000000020000000");
                [0u32, 0, 0x6801, 0x8004, 128, 1, 0, 0, 16].iter().for_each(|v| r.extend(v.to_le_bytes()));
                (XlsKey { base: sha1(&[&salt, &pw]), bits: 128, sha: true }, r)
            } else {
                let round = [&md5(&[&pw])[..5], &salt[..]].concat().repeat(16);
                (XlsKey { base: md5(&[&round])[..5].to_vec(), bits: 128, sha: false }, hex("010001000100"))
            };
            let verifier = [9u8; 16];
            let mut v = [&verifier[..], &if new_kind { sha1(&[&verifier]) } else { md5(&[&verifier]) }].concat();
            rc4(&key.block(0), &mut v);
            record.extend(salt);
            record.extend(&v[..16]);
            if new_kind {
                record.extend(20u32.to_le_bytes());
            }
            record.extend(&v[16..]);
            let mut file = cfb::CompoundFile::open(Cursor::new(plain.clone())).unwrap();
            let mut s = Vec::new();
            file.open_stream("/Workbook").unwrap().read_to_end(&mut s).unwrap();
            let bof = 4 + u16::from_le_bytes([s[2], s[3]]) as usize;
            let room = 4 + record.len();
            // Sheets begin later now.
            let mut at = 0;
            while at + 4 <= s.len() {
                let (id, len) = (u16::from_le_bytes([s[at], s[at + 1]]), u16::from_le_bytes([s[at + 2], s[at + 3]]) as usize);
                if id == 0x0085 {
                    let to = u32::from_le_bytes(s[at + 4..at + 8].try_into().unwrap()) + room as u32;
                    s[at + 4..at + 8].copy_from_slice(&to.to_le_bytes());
                }
                at += 4 + len;
            }
            let head = [&0x002Fu16.to_le_bytes()[..], &(record.len() as u16).to_le_bytes(), &record].concat();
            s.splice(bof..bof, head.clone());
            open_stream(&mut s, &key); // the same both ways
            s[bof..bof + room].copy_from_slice(&head);
            file.create_stream("/Workbook").unwrap().write_all(&s).unwrap();
            file.flush().unwrap();
            let locked = file.into_inner().into_inner();
            assert_eq!(open_xls(&locked, "").unwrap_err(), NEED_PASSWORD);
            assert_eq!(open_xls(&locked, "no").unwrap_err(), WRONG_PASSWORD);
            let open = open_xls(&locked, "비밀 1").unwrap().unwrap();
            assert_eq!(cell(&open, "x.xls"), "597");
        }
    }

    /// Locked the way a workbook is saved here: all of it comes back as it was, byte for byte.
    #[test]
    fn a_workbook_saved_with_a_password() {
        let mut file = cfb::CompoundFile::open(Cursor::new(book("xls"))).unwrap();
        let root = std::path::Path::new("/");
        // Records of a pivot cache and of a history, an embedded file, controls, macros, and the properties.
        let records = [&[0x64u8, 0, 6, 0][..], b"secret", &[0x38, 1, 4, 0], b"head", &[0x0A, 0, 0, 0]].concat();
        for dir in ["_SX_DB_CUR", "MBD0001", "MBD0001/inner", "_VBA_PROJECT_CUR"] {
            file.create_storage(root.join(dir)).unwrap();
        }
        let big = b"secret".repeat(3000);
        for (name, data) in [("_SX_DB_CUR/0001", &records[..]), ("Revision Log", &records), ("MBD0001/Package", &big), ("MBD0001/inner/\u{1}Ole10Native", b"secret"), ("Ctls", b"secret"), ("_VBA_PROJECT_CUR/dir", b"macro"), ("\u{5}SummaryInformation", b"secret")] {
            file.create_stream(root.join(name)).unwrap().write_all(data).unwrap();
        }
        file.flush().unwrap();
        let plain = file.into_inner().into_inner();
        let all = |bytes: &[u8]| {
            let mut f = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).unwrap();
            let names: Vec<_> = f.walk().filter(|e| e.is_stream() && !e.name().starts_with("\u{5}Doc")).map(|e| e.path().to_path_buf()).collect();
            let mut list: Vec<_> = names.into_iter().map(|n| { let mut d = Vec::new(); f.open_stream(&n).unwrap().read_to_end(&mut d).unwrap(); (n, d) }).collect();
            list.sort();
            list
        };
        assert!(lock_xls(b"no workbook", "a").is_err());
        let call = |cmd: &str, data: &[u8], password: &str| {
            let data = base64::engine::general_purpose::STANDARD.encode(data);
            crate::call(cmd, &json!({ "data": data, "password": password })).map(|v| base64::engine::general_purpose::STANDARD.decode(v.as_str().unwrap()).unwrap())
        };
        let locked = call("pkg.lock", &plain, "비밀 1").unwrap();
        for text in ["secret", "OMNIPRT1"] {
            let wide: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
            assert!(!locked.windows(wide.len()).any(|w| w == wide) && !locked.windows(text.len()).any(|w| w == text.as_bytes()), "{text} is in the clear");
        }
        // The heads of the records stay, and so does what the format never encrypts.
        let cache = all(&locked).into_iter().find(|s| s.0.ends_with("0001")).unwrap().1;
        assert!(cache[..4] == records[..4] && cache[10..18] == records[10..18] && cache != records);
        assert_eq!(call("pkg.unlock", &locked, "").unwrap_err(), NEED_PASSWORD);
        assert_eq!(call("pkg.unlock", &locked, "no").unwrap_err(), WRONG_PASSWORD);
        let open = call("pkg.unlock", &locked, "비밀 1").unwrap();
        assert!(all(&open) == all(&plain), "the streams are not what they were");
        assert_eq!(cell(&open, "x.xls"), "597");
        assert_eq!(call("pkg.unlock", &open, "").unwrap(), open);
    }

    #[test]
    fn an_opendocument_workbook_with_a_password() {
        let plain = book("ods");
        let locked = lock_odf(&plain, "비밀 1").unwrap();
        assert_eq!(open_odf(&locked, "no").unwrap_err(), WRONG_PASSWORD);
        assert_eq!(cell(&open_odf(&locked, "비밀 1").unwrap().unwrap(), "x.ods"), "597");
    }

    /// The oldest way: a key of 16 bytes over every byte, a verifier of 16 bits.
    #[test]
    fn a_workbook_behind_xor() {
        let plain = book("xls");
        let mut file = cfb::CompoundFile::open(Cursor::new(plain)).unwrap();
        let mut s = Vec::new();
        file.open_stream("/Workbook").unwrap().read_to_end(&mut s).unwrap();
        let bof = 4 + u16::from_le_bytes([s[2], s[3]]) as usize;
        let mut at = 0;
        while at + 4 <= s.len() {
            let (id, len) = (u16::from_le_bytes([s[at], s[at + 1]]), u16::from_le_bytes([s[at + 2], s[at + 3]]) as usize);
            if id == 0x0085 {
                let to = u32::from_le_bytes(s[at + 4..at + 8].try_into().unwrap()) + 10;
                s[at + 4..at + 8].copy_from_slice(&to.to_le_bytes());
            }
            at += 4 + len;
        }
        let word = ansi("abc");
        let record = [&0u16.to_le_bytes()[..], &0x5A31u16.to_le_bytes(), &xor_verifier(&word).to_le_bytes()].concat();
        let head = [&0x002Fu16.to_le_bytes()[..], &6u16.to_le_bytes(), &record].concat();
        s.splice(bof..bof, head.clone());
        let key = xor_key(&record, "abc").unwrap().unwrap();
        records(&mut s, |start, len, from, data| (from..data.len()).for_each(|i| data[i] = (data[i] ^ key[(start + len + i) % 16]).rotate_right(3)));
        s[bof..bof + 10].copy_from_slice(&head);
        file.create_stream("/Workbook").unwrap().write_all(&s).unwrap();
        file.flush().unwrap();
        let locked = file.into_inner().into_inner();
        assert_eq!(open_xls(&locked, "").unwrap_err(), NEED_PASSWORD);
        assert_eq!(open_xls(&locked, "abd").unwrap_err(), WRONG_PASSWORD);
        assert_eq!(cell(&open_xls(&locked, "abc").unwrap().unwrap(), "x.xls"), "597");
    }
}
