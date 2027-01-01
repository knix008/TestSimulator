//! Passwords of OpenDocument packages (.odt, .ods, .odp). Written: each part by AES-256 in CBC mode with a key by
//! PBKDF2. Read also: Blowfish with 8-byte feedback (the first way there was) and AES-256-GCM with a key by
//! Argon2id, where the whole package is one part.

use crate::crypt::{random_bytes, NEED_PASSWORD, WRONG_PASSWORD};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read, Write};

type Res<T> = Result<T, String>;

const OTHER_KIND: &str = "this kind of encryption cannot be opened";

fn sha1(bytes: &[u8]) -> Vec<u8> {
    Sha1::digest(bytes).to_vec()
}

/// Whether a file is an OpenDocument package whose parts need a password.
pub fn is_locked_odf(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK") && zip::ZipArchive::new(Cursor::new(bytes)).is_ok_and(|mut z| {
        let mut text = String::new();
        z.by_name(MANIFEST).is_ok_and(|mut f| f.read_to_string(&mut text).is_ok()) && text.contains("encryption-data")
    })
}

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

fn start_key(password: &str, sha256: bool) -> Vec<u8> {
    if sha256 { Sha256::digest(password.as_bytes()).to_vec() } else { sha1(password.as_bytes()) }
}

/// Blowfish with feedback of whole blocks; nothing is added at the end.
fn blowfish_open(key: &[u8], iv: &[u8], data: &[u8]) -> Res<Vec<u8>> {
    use aes::cipher::{BlockEncrypt, KeyInit};
    let cipher = blowfish::Blowfish::<byteorder::BigEndian>::new_from_slice(key).map_err(|_| OTHER_KIND.to_string())?;
    let mut last: [u8; 8] = iv.try_into().map_err(|_| OTHER_KIND.to_string())?;
    let mut out = Vec::with_capacity(data.len());
    for block in data.chunks(8) {
        let mut pad = last.into();
        cipher.encrypt_block(&mut pad);
        out.extend(block.iter().zip(pad).map(|(a, b)| a ^ b));
        last[..block.len()].copy_from_slice(block);
    }
    Ok(out)
}

fn gcm_open(key: &[u8], iv: &[u8], data: &[u8]) -> Res<Vec<u8>> {
    use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit};
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| OTHER_KIND.to_string())?;
    let iv: &[u8; 12] = iv.try_into().map_err(|_| OTHER_KIND.to_string())?;
    // The vector stands before the data too.
    let body = data.strip_prefix(iv).unwrap_or(data);
    cipher.decrypt(iv.into(), body).map_err(|_| WRONG_PASSWORD.to_string())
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
        let (how, derived) = (how.to_ascii_lowercase(), derived.to_ascii_lowercase());
        let start256 = node("start-key-generation").and_then(|n| n.attribute((NS, "start-key-generation-name"))).is_some_and(|n| n.to_ascii_lowercase().contains("sha256"));
        let start = start_key(password, start256);
        let salt = b64(derive, "salt")?;
        let size = derive.attribute((NS, "key-size")).and_then(|v| v.parse().ok()).unwrap_or(if how.contains("blowfish") { 16usize } else { 32 });
        let mut key = vec![0u8; size.clamp(1, 64)];
        if derived.contains("argon2id") {
            // These three belong to no version of the format yet: found by their names.
            let number = |name: &str| derive.attributes().find(|a| a.name() == name).and_then(|a| a.value().parse::<u32>().ok()).ok_or_else(|| OTHER_KIND.to_string());
            let (rounds, memory, lanes) = (number("argon2-iterations")?, number("argon2-memory")?, number("argon2-lanes")?);
            // A file that asks for more than 1 GB is refused.
            if memory > 1 << 20 || rounds > 1000 {
                return Err(OTHER_KIND.into());
            }
            let params = argon2::Params::new(memory, rounds, lanes, Some(key.len())).map_err(|_| OTHER_KIND.to_string())?;
            argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params).hash_password_into(&start, &salt, &mut key).map_err(|_| OTHER_KIND.to_string())?;
        } else if derived.contains("pbkdf2") {
            let rounds = derive.attribute((NS, "iteration-count")).and_then(|v| v.parse().ok()).unwrap_or(1024u32);
            pbkdf2::pbkdf2_hmac::<Sha1>(&start, &salt, rounds, &mut key);
        } else {
            return Err(OTHER_KIND.into());
        }
        let Some(part) = parts.iter_mut().find(|p| p.0 == path) else { continue };
        let iv = b64(algorithm, "initialisation-vector")?;
        let clear = if how.ends_with("aes256-cbc") {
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
            clear
        } else if how.contains("aes256-gcm") {
            gcm_open(&key, &iv, &part.1)?
        } else if how.contains("blowfish") {
            blowfish_open(&key, &iv, &part.1)?
        } else {
            return Err(OTHER_KIND.into());
        };
        let kind = secret.attribute((NS, "checksum-type")).unwrap_or("").to_ascii_lowercase();
        let first = &clear[..clear.len().min(1024)];
        let sum = if kind.contains("sha256") { Sha256::digest(first).to_vec() } else { sha1(first) };
        if secret.has_attribute((NS, "checksum")) && sum != b64(secret, "checksum")? {
            return Err(WRONG_PASSWORD.into());
        }
        let open = if clear.starts_with(b"PK") { clear } else { inflate(&clear)? };
        // The whole package in one part.
        if path == "encrypted-package" {
            return Ok(Some(open));
        }
        part.1 = open;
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
    let key = pbkdf2::pbkdf2_hmac_array::<Sha1, 32>(&start_key(password, true), &salt, ROUNDS);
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

    fn plain() -> Vec<u8> {
        let doc = crate::import("a.md", "# 제목\n\nsecret words".as_bytes()).unwrap();
        crate::export(&doc, "odt").unwrap()
    }

    fn text(bytes: &[u8]) -> String {
        serde_json::to_string(&crate::import("a.odt", bytes).unwrap().blocks).unwrap()
    }

    #[test]
    fn a_text_document_with_a_password() {
        let mut doc = crate::import("a.odt", &plain()).unwrap();
        doc.password = "비밀 1".into();
        let locked = crate::export(&doc, "odt").unwrap();
        assert!(is_locked_odf(&locked) && !is_locked_odf(&plain()));
        let inside = entries(&locked).unwrap();
        assert!(inside.iter().all(|(n, d)| n == "mimetype" || n == MANIFEST || !d.windows(5).any(|w| w == b"<?xml")), "a part is readable");
        assert_eq!(inside[0].0, "mimetype");
        assert_eq!(crate::import("a.odt", &locked).unwrap_err().to_string(), NEED_PASSWORD);
        assert_eq!(crate::import_with_password("a.odt", &locked, "no").unwrap_err().to_string(), WRONG_PASSWORD);
        let back = crate::import_with_password("a.odt", &locked, "비밀 1").unwrap();
        assert_eq!((back.password.as_str(), serde_json::to_string(&back.blocks).unwrap()), ("비밀 1", text(&plain())));
    }

    fn secret(algorithm: &str, iv: &[u8], start: &str, derive: &str, sum: &str) -> String {
        let code = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        format!("<manifest:encryption-data {sum}><manifest:algorithm manifest:algorithm-name=\"{algorithm}\" manifest:initialisation-vector=\"{}\"/><manifest:start-key-generation manifest:start-key-generation-name=\"{start}\"/><manifest:key-derivation {derive} manifest:salt=\"{}\"/></manifest:encryption-data>", code(iv), code(&[5; 16]))
    }

    fn manifest(entries: &str) -> (String, Vec<u8>) {
        (MANIFEST.into(), format!("<manifest:manifest xmlns:manifest=\"{NS}\" xmlns:loext=\"urn:x\">{entries}</manifest:manifest>").into_bytes())
    }

    /// The first kind there was: Blowfish, SHA-1 and 1,024 rounds.
    #[test]
    fn parts_behind_blowfish() {
        use aes::cipher::{BlockEncrypt, KeyInit};
        let mut key = [0u8; 16];
        pbkdf2::pbkdf2_hmac::<Sha1>(&sha1(b"abc"), &[5; 16], 1024, &mut key);
        let mut list = String::new();
        let mut parts = entries(&plain()).unwrap();
        for (path, data) in parts.iter_mut().filter(|p| p.0 != MANIFEST && p.0 != "mimetype") {
            let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
            z.write_all(data).unwrap();
            *data = z.finish().unwrap();
            let sum = base64::engine::general_purpose::STANDARD.encode(sha1(&data[..data.len().min(1024)]));
            let mut last = [3u8; 8];
            let cipher = blowfish::Blowfish::<byteorder::BigEndian>::new_from_slice(&key).unwrap();
            for block in data.chunks_mut(8) {
                let mut pad = last.into();
                cipher.encrypt_block(&mut pad);
                block.iter_mut().zip(pad).for_each(|(a, b)| *a ^= b);
                last[..block.len()].copy_from_slice(block);
            }
            let how = secret("Blowfish CFB", &[3; 8], "SHA1", "manifest:key-derivation-name=\"PBKDF2\" manifest:iteration-count=\"1024\" manifest:key-size=\"16\"", &format!("manifest:checksum-type=\"SHA1/1K\" manifest:checksum=\"{sum}\""));
            list += &format!("<manifest:file-entry manifest:full-path=\"{path}\" manifest:media-type=\"\">{how}</manifest:file-entry>");
        }
        parts.retain(|p| p.0 != MANIFEST);
        parts.push(manifest(&list));
        let locked = pack(&parts, true).unwrap();
        assert_eq!(open_odf(&locked, "no").unwrap_err(), WRONG_PASSWORD);
        assert_eq!(text(&open_odf(&locked, "abc").unwrap().unwrap()), text(&plain()));
    }

    /// The newest kind: the whole package in one part behind AES-GCM, the key by Argon2id.
    #[test]
    fn a_package_behind_gcm() {
        use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit};
        let mut key = [0u8; 32];
        let params = argon2::Params::new(256, 2, 4, Some(32)).unwrap();
        argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params).hash_password_into(&Sha256::digest(b"abc"), &[5; 16], &mut key).unwrap();
        let body = Aes256Gcm::new_from_slice(&key).unwrap().encrypt((&[3u8; 12]).into(), &plain()[..]).unwrap();
        let how = secret("http://www.w3.org/2009/xmlenc11#aes256-gcm", &[3; 12], "http://www.w3.org/2001/04/xmlenc#sha256", "manifest:key-derivation-name=\"urn:x:argon2id\" manifest:key-size=\"32\" loext:argon2-iterations=\"2\" loext:argon2-memory=\"256\" loext:argon2-lanes=\"4\"", "");
        let list = format!("<manifest:file-entry manifest:full-path=\"encrypted-package\" manifest:media-type=\"application/vnd.oasis.opendocument.text\">{how}</manifest:file-entry>");
        for before in [&[3u8; 12][..], &[]] {
            let locked = pack(&[("mimetype".into(), b"application/vnd.oasis.opendocument.text".to_vec()), ("encrypted-package".into(), [before, &body].concat()), manifest(&list)], true).unwrap();
            assert_eq!(open_odf(&locked, "no").unwrap_err(), WRONG_PASSWORD);
            assert_eq!(open_odf(&locked, "abc").unwrap().unwrap(), plain());
        }
    }
}
