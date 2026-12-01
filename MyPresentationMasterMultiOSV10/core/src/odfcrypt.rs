//! OpenDocument password encryption (ODF 1.2 §3.8 manifest encryption): every stream but
//! `mimetype` and the manifest is deflated, then encrypted with AES-256-CBC; the key is
//! PBKDF2-HMAC-SHA1 (100 000 iterations, one 16-byte salt per file, so the key is derived once;
//! files with a salt per stream are read too) over the SHA-256 start key of the UTF-8
//! password; the checksum is SHA-256 of the first 1024 bytes of the deflated data.

use crate::offcrypto::{b64_decode, b64_encode, cbc_decrypt, cbc_encrypt, Hash, Rng, E_PASSWORD_REQUIRED, E_PASSWORD_WRONG};
use crate::xml;
use crate::zip::{self, ZipWriter};
use std::fmt::Write as _;

const ITER: u32 = 100_000;

pub fn pbkdf2_sha1(password: &[u8], salt: &[u8], iter: u32, len: usize) -> Vec<u8> {
    let h = Hash::Sha1;
    let mut out = Vec::new();
    let mut block = 1u32;
    while out.len() < len {
        let mut u = h.hmac(password, &[salt, &block.to_be_bytes()].concat());
        let mut t = u.clone();
        for _ in 1..iter {
            u = h.hmac(password, &u);
            for (a, b) in t.iter_mut().zip(&u) {
                *a ^= b;
            }
        }
        out.extend(t);
        block += 1;
    }
    out.truncate(len);
    out
}

/// True when the package's manifest has encrypted entries.
pub fn is_encrypted(z: &zip::Zip) -> bool {
    z.get("META-INF/manifest.xml").map(|m| String::from_utf8_lossy(m).contains("encryption-data")).unwrap_or(false)
}

pub fn encrypt(odp: &[u8], password: &str, seed: &[u8]) -> Result<Vec<u8>, String> {
    encrypt_iter(odp, password, seed, ITER)
}

pub fn encrypt_iter(odp: &[u8], password: &str, seed: &[u8], iter: u32) -> Result<Vec<u8>, String> {
    let z = zip::read(odp)?;
    let manifest = xml::parse(z.get("META-INF/manifest.xml").ok_or("manifest is missing")?)?;
    let mut rng = Rng::new(&[seed, odp.get(..64).unwrap_or(odp)].concat());
    let start = Hash::Sha256.digest(&[password.as_bytes()]);
    let salt = rng.bytes(16);
    let key = pbkdf2_sha1(&start, &salt, iter, 32);
    let mut w = ZipWriter::new();
    let mut entries = String::new();
    w.add("mimetype", z.get("mimetype").ok_or("mimetype is missing")?, false)?;
    for (name, data) in &z.entries {
        if name == "mimetype" || name == "META-INF/manifest.xml" {
            continue;
        }
        let media = manifest
            .children_named("manifest:file-entry")
            .find(|e| e.attr("manifest:full-path") == Some(name.as_str()))
            .and_then(|e| e.attr("manifest:media-type"))
            .unwrap_or("")
            .to_string();
        let deflated = miniz_oxide::deflate::compress_to_vec(data, 6);
        let iv = rng.bytes(16);
        let mut padded = deflated.clone();
        let pad = 16 - padded.len() % 16;
        padded.extend(std::iter::repeat(pad as u8).take(pad));
        let enc = cbc_encrypt(&key, &iv, &padded)?;
        let check = Hash::Sha256.digest(&[&deflated[..deflated.len().min(1024)]]);
        w.add(name, &enc, false)?;
        let _ = write!(
            entries,
            "<manifest:file-entry manifest:full-path=\"{}\" manifest:media-type=\"{}\" manifest:size=\"{}\"><manifest:encryption-data manifest:checksum-type=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k\" manifest:checksum=\"{}\"><manifest:algorithm manifest:algorithm-name=\"http://www.w3.org/2001/04/xmlenc#aes256-cbc\" manifest:initialisation-vector=\"{}\"/><manifest:start-key-generation manifest:start-key-generation-name=\"http://www.w3.org/2000/09/xmldsig#sha256\" manifest:key-size=\"32\"/><manifest:key-derivation manifest:key-derivation-name=\"PBKDF2\" manifest:key-size=\"32\" manifest:iteration-count=\"{iter}\" manifest:salt=\"{}\"/></manifest:encryption-data></manifest:file-entry>",
            crate::xml::esc(name),
            crate::xml::esc(&media),
            data.len(),
            b64_encode(&check),
            b64_encode(&iv),
            b64_encode(&salt)
        );
    }
    // directory entries (charts) and the root keep their plain manifest lines
    let mut dirs = String::new();
    for e in manifest.children_named("manifest:file-entry") {
        let p = e.attr("manifest:full-path").unwrap_or("");
        if p == "/" || p.ends_with('/') {
            let _ = write!(dirs, "<manifest:file-entry manifest:full-path=\"{}\" manifest:media-type=\"{}\"{}/>", crate::xml::esc(p), crate::xml::esc(e.attr("manifest:media-type").unwrap_or("")), if p == "/" { " manifest:version=\"1.3\"" } else { "" });
        }
    }
    let m = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\">{dirs}{entries}</manifest:manifest>");
    w.add("META-INF/manifest.xml", m.as_bytes(), true)?;
    w.finish()
}

/// Plain package from an encrypted one (`password` None → E_PASSWORD_REQUIRED).
pub fn decrypt(odp: &[u8], password: Option<&str>) -> Result<Vec<u8>, String> {
    let z = zip::read(odp)?;
    let Some(password) = password else { return Err(format!("{E_PASSWORD_REQUIRED}: this presentation is protected with a password")) };
    let manifest = xml::parse(z.get("META-INF/manifest.xml").ok_or("manifest is missing")?)?;
    let mut keys: Vec<(Vec<u8>, Vec<u8>, u32, usize, Vec<u8>)> = Vec::new();
    let mut w = ZipWriter::new();
    let mut plain_manifest = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\">");
    w.add("mimetype", z.get("mimetype").unwrap_or(b"application/vnd.oasis.opendocument.presentation"), false)?;
    for e in manifest.children_named("manifest:file-entry") {
        let path = e.attr("manifest:full-path").unwrap_or("").to_string();
        let _ = write!(plain_manifest, "<manifest:file-entry manifest:full-path=\"{}\" manifest:media-type=\"{}\"/>", crate::xml::esc(&path), crate::xml::esc(e.attr("manifest:media-type").unwrap_or("")));
        if path == "/" || path.ends_with('/') {
            continue;
        }
        let Some(data) = z.get(&path) else { continue };
        let Some(ed) = e.child("manifest:encryption-data") else {
            w.add(&path, data, true)?;
            continue;
        };
        let alg = ed.child("manifest:algorithm");
        if !alg.and_then(|a| a.attr("manifest:algorithm-name")).unwrap_or("").contains("aes256-cbc") {
            return Err("unsupported OpenDocument encryption (only AES-256 is supported; Blowfish files from old versions are not)".into());
        }
        let iv = b64_decode(alg.and_then(|a| a.attr("manifest:initialisation-vector")).unwrap_or(""));
        let kd = ed.child("manifest:key-derivation");
        let salt = b64_decode(kd.and_then(|k| k.attr("manifest:salt")).unwrap_or(""));
        let iter = kd.and_then(|k| k.attr_f("manifest:iteration-count")).unwrap_or(1024.0) as u32;
        let size = kd.and_then(|k| k.attr_f("manifest:key-size")).unwrap_or(32.0) as usize;
        let skg = ed.child("manifest:start-key-generation").and_then(|s| s.attr("manifest:start-key-generation-name")).unwrap_or("sha1");
        let start = if skg.contains("sha256") { Hash::Sha256.digest(&[password.as_bytes()]) } else { Hash::Sha1.digest(&[password.as_bytes()]) };
        let key = match keys.iter().find(|k| k.0 == start && k.1 == salt && k.2 == iter && k.3 == size) {
            Some(k) => k.4.clone(),
            None => {
                let k = pbkdf2_sha1(&start, &salt, iter, size);
                keys.push((start.clone(), salt.clone(), iter, size, k.clone()));
                k
            }
        };
        let mut dec = cbc_decrypt(&key, &iv, data)?;
        if let Some(&p) = dec.last() {
            if (1..=16).contains(&p) && dec.len() >= p as usize {
                dec.truncate(dec.len() - p as usize);
            }
        }
        let ct = ed.attr("manifest:checksum-type").unwrap_or("");
        let want = b64_decode(ed.attr("manifest:checksum").unwrap_or(""));
        let got = if ct.contains("sha256") { Hash::Sha256.digest(&[&dec[..dec.len().min(1024)]]) } else { Hash::Sha1.digest(&[&dec[..dec.len().min(1024)]]) };
        if !want.is_empty() && got != want {
            return Err(format!("{E_PASSWORD_WRONG}: the password is not correct"));
        }
        let plain = miniz_oxide::inflate::decompress_to_vec(&dec).map_err(|_| format!("{E_PASSWORD_WRONG}: the password is not correct"))?;
        w.add(&path, &plain, true)?;
    }
    plain_manifest.push_str("</manifest:manifest>");
    w.add("META-INF/manifest.xml", plain_manifest.as_bytes(), true)?;
    w.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pbkdf2_vector() {
        // RFC 6070: P="password", S="salt", c=2, dkLen=20
        let k = pbkdf2_sha1(b"password", b"salt", 2, 20);
        assert_eq!(&k[..4], &[0xea, 0x6c, 0x01, 0x4d]);
    }
}
