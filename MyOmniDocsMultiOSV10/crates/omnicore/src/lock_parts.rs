//! Passwords of the files that are not encrypted as a whole: the streams of an old .xls workbook (RC4, read
//! only) and the parts of an OpenDocument package (AES-256 in CBC mode, keys by PBKDF2; read and written).

use docscore::crypt::{random_bytes, NEED_PASSWORD, WRONG_PASSWORD};
use old::{md5, rc4};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read, Write};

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
const NO_PASSWORD: &str = "VelvetSweatshop";
const OTHER_KIND: &str = "this kind of encryption cannot be opened";
const BLOCK: usize = 1024;

fn sha1(parts: &[&[u8]]) -> Vec<u8> {
    let mut h = Sha1::new();
    parts.iter().for_each(|p| h.update(p));
    h.finalize().to_vec()
}

// ───────────────────────── .xls

/// The key of each 1,024 bytes of the workbook stream.
struct XlsKey {
    base: Vec<u8>,
    bits: usize,
    sha: bool,
}

impl XlsKey {
    /// What the FILEPASS record says with `password`; None when the password is another one.
    fn of(record: &[u8], password: &str) -> Res<Option<XlsKey>> {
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

    fn block(&self, n: u32) -> Vec<u8> {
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

fn filepass(stream: &[u8]) -> Option<(usize, usize)> {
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

/// The stream in the clear: record heads and some records were never encrypted, but count in the key stream.
fn open_stream(stream: &mut [u8], key: &XlsKey) {
    let mut pad = vec![0u8; stream.len()];
    pad.chunks_mut(BLOCK).enumerate().for_each(|(n, b)| rc4(&key.block(n as u32), b));
    let mut at = 0;
    while at + 4 <= stream.len() {
        let id = u16::from_le_bytes([stream[at], stream[at + 1]]);
        let len = u16::from_le_bytes([stream[at + 2], stream[at + 3]]) as usize;
        let end = (at + 4 + len).min(stream.len());
        let skip = match id {
            // BOF, FILEPASS, INTERFACEHDR, RRDINFO, RRDHEAD, USREXCL, FILELOCK
            0x0809 | 0x002F | 0x00E1 | 0x0196 | 0x0138 | 0x0194 | 0x0195 => usize::MAX,
            // BOUNDSHEET: where the sheet begins
            0x0085 => 4,
            _ => 0,
        };
        for i in (at + 4).saturating_add(skip)..end {
            stream[i] ^= pad[i];
        }
        // FILEPASS itself becomes a record nobody knows.
        if id == 0x002F {
            stream[at..at + 2].copy_from_slice(&0x0FFFu16.to_le_bytes());
            stream[at + 4..end].fill(0);
        }
        at = end;
    }
}

/// An .xls in the clear (None: it has no password).
pub fn open_xls(bytes: &[u8], password: &str) -> Res<Option<Vec<u8>>> {
    let Ok(mut file) = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())) else { return Ok(None) };
    let Some(name) = ["/Workbook", "/Book"].into_iter().find(|n| file.exists(n)) else { return Ok(None) };
    let mut stream = Vec::new();
    file.open_stream(name).and_then(|mut s| s.read_to_end(&mut stream)).map_err(|e| e.to_string())?;
    let Some((at, len)) = filepass(&stream) else { return Ok(None) };
    let record = stream[at + 4..at + 4 + len].to_vec();
    let key = match XlsKey::of(&record, if password.is_empty() { NO_PASSWORD } else { password })? {
        Some(k) => k,
        None => return Err(if password.is_empty() { NEED_PASSWORD } else { WRONG_PASSWORD }.into()),
    };
    open_stream(&mut stream, &key);
    file.open_stream(name).and_then(|mut s| s.write_all(&stream)).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    Ok(Some(file.into_inner().into_inner()))
}

// ───────────────────────── OpenDocument

const MANIFEST: &str = "META-INF/manifest.xml";
const NS: &str = "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0";
const ROUNDS: u32 = 100_000;

fn inflate(data: &[u8]) -> Res<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::DeflateDecoder::new(data).read_to_end(&mut out).map_err(|_| WRONG_PASSWORD.to_string())?;
    Ok(out)
}

fn entries(bytes: &[u8]) -> Res<Vec<(String, Vec<u8>)>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        let mut data = Vec::new();
        f.read_to_end(&mut data).map_err(|e| e.to_string())?;
        out.push((f.name().to_string(), data));
    }
    Ok(out)
}

/// Writes the parts; mimetype and the encrypted ones are stored as they are.
fn pack(parts: &[(String, Vec<u8>)], stored: bool) -> Res<Vec<u8>> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in parts {
        let keep = name == "mimetype" || (stored && name != MANIFEST);
        let how = zip::write::SimpleFileOptions::default().compression_method(if keep { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated });
        if name.ends_with('/') {
            zip.add_directory(name.as_str(), how).map_err(|e| e.to_string())?;
            continue;
        }
        zip.start_file(name.as_str(), how).map_err(|e| e.to_string())?;
        zip.write_all(data).map_err(|e| e.to_string())?;
    }
    Ok(zip.finish().map_err(|e| e.to_string())?.into_inner())
}

fn aes_key(password: &str, salt: &[u8], rounds: u32, sha256_start: bool) -> [u8; 32] {
    let start = if sha256_start { Sha256::digest(password.as_bytes()).to_vec() } else { sha1(&[password.as_bytes()]) };
    pbkdf2::pbkdf2_hmac_array::<Sha1, 32>(&start, salt, rounds)
}

/// An OpenDocument file in the clear (None: it has no password).
pub fn open_odf(bytes: &[u8], password: &str) -> Res<Option<Vec<u8>>> {
    use aes::cipher::{block_padding::NoPadding, BlockDecryptMut, KeyIvInit};
    use base64::Engine as _;
    let mut parts = entries(bytes)?;
    let Some(manifest) = parts.iter().find(|p| p.0 == MANIFEST).map(|p| String::from_utf8_lossy(&p.1).into_owned()) else { return Ok(None) };
    if !manifest.contains("encryption-data") {
        return Ok(None);
    }
    if password.is_empty() {
        return Err(NEED_PASSWORD.into());
    }
    let options = roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() };
    let doc = roxmltree::Document::parse_with_options(&manifest, options).map_err(|e| e.to_string())?;
    let b64 = |n: roxmltree::Node, name: &str| base64::engine::general_purpose::STANDARD.decode(n.attribute((NS, name)).unwrap_or("")).map_err(|e| e.to_string());
    for entry in doc.descendants().filter(|n| n.has_tag_name((NS, "file-entry"))) {
        let child = |of: roxmltree::Node, name: &str| of.children().find(|n| n.has_tag_name((NS, name))).map(|n| n.id());
        let Some(secret) = child(entry, "encryption-data").and_then(|i| doc.get_node(i)) else { continue };
        let path = entry.attribute((NS, "full-path")).unwrap_or("");
        let node = |name: &str| child(secret, name).and_then(|i| doc.get_node(i));
        let (Some(algorithm), Some(derive)) = (node("algorithm"), node("key-derivation")) else { return Err(OTHER_KIND.into()) };
        let how = algorithm.attribute((NS, "algorithm-name")).unwrap_or("");
        let derived = derive.attribute((NS, "key-derivation-name")).unwrap_or("");
        if !how.ends_with("aes256-cbc") || !derived.to_ascii_lowercase().contains("pbkdf2") {
            return Err(OTHER_KIND.into());
        }
        let start256 = node("start-key-generation").and_then(|n| n.attribute((NS, "start-key-generation-name"))).is_some_and(|n| n.to_ascii_lowercase().contains("sha256"));
        let rounds = derive.attribute((NS, "iteration-count")).and_then(|v| v.parse().ok()).unwrap_or(1024u32);
        let key = aes_key(password, &b64(derive, "salt")?, rounds, start256);
        let Some(part) = parts.iter_mut().find(|p| p.0 == path) else { continue };
        let iv = b64(algorithm, "initialisation-vector")?;
        let mut clear = cbc::Decryptor::<aes::Aes256>::new_from_slices(&key, &iv)
            .map_err(|_| OTHER_KIND.to_string())?
            .decrypt_padded_vec_mut::<NoPadding>(&part.1)
            .map_err(|_| "the file is damaged".to_string())?;
        // The last byte says how many were added to fill the last block.
        let added = clear.last().copied().unwrap_or(0) as usize;
        if added == 0 || added > 16 || added > clear.len() {
            return Err(WRONG_PASSWORD.into());
        }
        clear.truncate(clear.len() - added);
        let kind = secret.attribute((NS, "checksum-type")).unwrap_or("").to_ascii_lowercase();
        let first = &clear[..clear.len().min(1024)];
        let sum = if kind.contains("sha256") { Sha256::digest(first).to_vec() } else { sha1(&[first]) };
        if secret.has_attribute((NS, "checksum")) && sum != b64(secret, "checksum")? {
            return Err(WRONG_PASSWORD.into());
        }
        part.1 = inflate(&clear)?;
    }
    let plain = without_secrets(&manifest, &doc);
    if let Some(p) = parts.iter_mut().find(|p| p.0 == MANIFEST) {
        p.1 = plain.into_bytes();
    }
    pack(&parts, false).map(Some)
}

/// The manifest without its encryption entries.
fn without_secrets(manifest: &str, doc: &roxmltree::Document) -> String {
    let mut out = manifest.to_string();
    let mut cuts: Vec<_> = doc.descendants().filter(|n| n.has_tag_name((NS, "encryption-data"))).map(|n| n.range()).collect();
    cuts.sort_by_key(|r| std::cmp::Reverse(r.start));
    cuts.into_iter().for_each(|r| out.replace_range(r, ""));
    out
}

/// An OpenDocument file whose parts need `password`.
pub fn lock_odf(bytes: &[u8], password: &str) -> Res<Vec<u8>> {
    use aes::cipher::{block_padding::NoPadding, BlockEncryptMut, KeyIvInit};
    use base64::Engine as _;
    let code = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let mut parts = entries(bytes)?;
    let manifest = parts.iter().find(|p| p.0 == MANIFEST).map(|p| String::from_utf8_lossy(&p.1).into_owned()).ok_or("not an OpenDocument file")?;
    let salt = random_bytes(bytes, 16);
    let key = aes_key(password, &salt, ROUNDS, true);
    let doc = roxmltree::Document::parse(&manifest).map_err(|e| e.to_string())?;
    let mut new = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\">");
    let escape = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;");
    let entry = |path: &str, kind: &str, more: &str, inside: &str| format!("<manifest:file-entry manifest:full-path=\"{}\" manifest:media-type=\"{}\"{more}>{inside}</manifest:file-entry>", escape(path), escape(kind));
    let listed: Vec<(String, String)> = doc
        .descendants()
        .filter(|n| n.has_tag_name((NS, "file-entry")))
        .map(|n| (n.attribute((NS, "full-path")).unwrap_or("").to_string(), n.attribute((NS, "media-type")).unwrap_or("").to_string()))
        .collect();
    for (path, kind) in listed.iter().filter(|e| !parts.iter().any(|p| p.0 == e.0)) {
        new += &entry(path, kind, if path == "/" { " manifest:version=\"1.3\"" } else { "" }, "");
    }
    for (path, data) in parts.iter_mut().filter(|p| p.0 != MANIFEST && p.0 != "mimetype" && !p.0.ends_with('/')) {
        let kind = listed.iter().find(|e| e.0 == *path).map_or("", |e| e.1.as_str());
        let size = data.len();
        let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        z.write_all(data).map_err(|e| e.to_string())?;
        let mut body = z.finish().map_err(|e| e.to_string())?;
        let sum = Sha256::digest(&body[..body.len().min(1024)]);
        let iv = random_bytes(&salt, 16);
        let added = 16 - body.len() % 16;
        body.extend(random_bytes(&iv, added - 1));
        body.push(added as u8);
        *data = cbc::Encryptor::<aes::Aes256>::new_from_slices(&key, &iv).map_err(|e| e.to_string())?.encrypt_padded_vec_mut::<NoPadding>(&body);
        let secret = format!(
            "<manifest:encryption-data manifest:checksum-type=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k\" manifest:checksum=\"{}\"><manifest:algorithm manifest:algorithm-name=\"http://www.w3.org/2001/04/xmlenc#aes256-cbc\" manifest:initialisation-vector=\"{}\"/><manifest:start-key-generation manifest:start-key-generation-name=\"http://www.w3.org/2000/09/xmldsig#sha256\" manifest:key-size=\"32\"/><manifest:key-derivation manifest:key-derivation-name=\"PBKDF2\" manifest:key-size=\"32\" manifest:iteration-count=\"{ROUNDS}\" manifest:salt=\"{}\"/></manifest:encryption-data>",
            code(&sum),
            code(&iv),
            code(&salt)
        );
        new += &entry(path, kind, &format!(" manifest:size=\"{size}\""), &secret);
    }
    new += "</manifest:manifest>";
    if let Some(p) = parts.iter_mut().find(|p| p.0 == MANIFEST) {
        p.1 = new.into_bytes();
    }
    pack(&parts, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;
    use serde_json::json;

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

    #[test]
    fn an_opendocument_workbook_with_a_password() {
        let plain = book("ods");
        assert!(open_odf(&plain, "").unwrap().is_none());
        let locked = lock_odf(&plain, "비밀 1").unwrap();
        let inside = entries(&locked).unwrap();
        assert!(inside.iter().all(|(n, d)| n == "mimetype" || n == MANIFEST || !d.windows(5).any(|w| w == b"<?xml")), "a part is readable");
        assert_eq!(inside[0].0, "mimetype");
        assert_eq!(open_odf(&locked, "").unwrap_err(), NEED_PASSWORD);
        assert_eq!(open_odf(&locked, "no").unwrap_err(), WRONG_PASSWORD);
        let open = open_odf(&locked, "비밀 1").unwrap().unwrap();
        assert_eq!(cell(&open, "x.ods"), "597");
    }
}
