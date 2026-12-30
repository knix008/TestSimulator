//! Distribution documents and documents with a password.
use aes::cipher::{generic_array::GenericArray, BlockDecrypt, BlockEncrypt, KeyInit};
use aes::{Aes128, Aes256};
use base64::Engine as _;
use sha1::{Digest, Sha1};
use sha2::Sha256;
use std::io::{Cursor, Read, Write};

/// The random numbers of the Microsoft C library, which the format relies on.
struct Rand(u32);
impl Rand {
    fn next(&mut self) -> u32 {
        self.0 = self.0.wrapping_mul(214013).wrapping_add(2531011);
        self.0 >> 16 & 0x7FFF
    }
}

/// Opens a stream of a distribution document: `seed` is the 256-byte record at its start.
pub fn open_distribution(seed: &[u8], body: &[u8]) -> Option<Vec<u8>> {
    let mut d = seed.get(..256)?.to_vec();
    let mut r = Rand(u32::from_le_bytes(d[..4].try_into().ok()?));
    let (mut n, mut key) = (0, 0u8);
    for (i, b) in d.iter_mut().enumerate() {
        if n == 0 {
            key = r.next() as u8;
            n = (r.next() & 15) + 1;
        }
        if i >= 4 {
            *b ^= key;
        }
        n -= 1;
    }
    let at = 4 + (d[0] & 15) as usize;
    Some(aes_ecb(d.get(at..at + 16)?, body))
}

fn aes_ecb(key: &[u8], data: &[u8]) -> Vec<u8> {
    let c = Aes128::new(GenericArray::from_slice(key));
    let mut out = data.to_vec();
    out.chunks_exact_mut(16).for_each(|b| c.decrypt_block(GenericArray::from_mut_slice(b)));
    out
}

/// The key made from a password: every letter goes in with a turned copy of the letter before it.
pub fn key_of(password: &str) -> [u8; 16] {
    let mut last = 0xECu8;
    let mut h = Sha1::new();
    for b in password.bytes() {
        h.update([last.rotate_left(1), b]);
        last = b;
    }
    h.finalize()[..16].try_into().unwrap()
}

/// A stream of a document with a password: AES that feeds back one bit at a time.
pub fn cfb1(key: &[u8; 16], data: &[u8], seal: bool) -> Vec<u8> {
    let c = Aes128::new(GenericArray::from_slice(key));
    let mut reg = 0u128;
    data.iter().map(|byte| {
        let mut out = 0u8;
        for k in (0..8).rev() {
            let mut b = GenericArray::from(reg.to_be_bytes());
            c.encrypt_block(&mut b);
            let bit = byte >> k & 1;
            let r = bit ^ (b[0] >> 7);
            out |= r << k;
            reg = reg << 1 | if seal { r } else { bit } as u128;
        }
        out
    }).collect()
}

/// The older format: DES with a key folded from the letters.
pub fn des_open(password: &str, data: &[u8]) -> Vec<u8> {
    let mut roll = [0u8; 7];
    for (i, b) in password.encode_utf16().flat_map(u16::to_le_bytes).enumerate() {
        roll[i % 7] = (roll[i % 7] ^ b).rotate_left(1);
    }
    let bits = roll.iter().fold(0u64, |a, b| a << 8 | *b as u64);
    let key: [u8; 8] = std::array::from_fn(|i| ((bits >> (49 - 7 * i) & 0x7F) << 1) as u8);
    let c = des::Des::new(GenericArray::from_slice(&key));
    let mut out = data.to_vec();
    out.chunks_exact_mut(8).for_each(|b| c.decrypt_block(GenericArray::from_mut_slice(b)));
    out
}

fn package_key(password: &str, salt: &[u8], rounds: u32) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha1>(&Sha256::digest(password.as_bytes()), salt, rounds, &mut key);
    key
}
fn cbc(key: &[u8; 32], iv: &[u8; 16], data: &[u8], seal: bool) -> Vec<u8> {
    let c = Aes256::new(GenericArray::from_slice(key));
    let mut last = u128::from_be_bytes(*iv);
    let mut out = Vec::with_capacity(data.len());
    for b in data.chunks_exact(16) {
        let v = u128::from_be_bytes(b.try_into().unwrap());
        let mut g = GenericArray::from((if seal { v ^ last } else { v }).to_be_bytes());
        if seal { c.encrypt_block(&mut g) } else { c.decrypt_block(&mut g) }
        let r = u128::from_be_bytes(g.into());
        let r = if seal { r } else { r ^ last };
        last = if seal { r } else { v };
        out.extend(r.to_be_bytes());
    }
    out
}

const MANIFEST: &str = "META-INF/manifest.xml";
fn entries(data: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut z = zip::ZipArchive::new(Cursor::new(data)).map_err(|e| format!("broken file: {e}"))?;
    let mut out = vec![];
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        if f.is_file() {
            let mut v = vec![];
            f.read_to_end(&mut v).map_err(|e| e.to_string())?;
            out.push((f.name().to_string(), v));
        }
    }
    Ok(out)
}
fn pack(list: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    for (n, d) in list {
        let how = if n == "mimetype" { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated };
        z.start_file(n, zip::write::SimpleFileOptions::default().compression_method(how)).map_err(|e| e.to_string())?;
        z.write_all(d).map_err(|e| e.to_string())?;
    }
    Ok(z.finish().map_err(|e| e.to_string())?.into_inner())
}

/// Opens a package with a password: the same package without one.
pub fn open_package(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let mut list = entries(data)?;
    let manifest = list.iter().find(|e| e.0 == MANIFEST).map(|e| String::from_utf8_lossy(&e.1).to_string()).ok_or("no manifest")?;
    let x = roxmltree::Document::parse(&manifest).map_err(|e| e.to_string())?;
    let at = |n: roxmltree::Node, s: &str| n.attributes().find(|a| a.name() == s).map_or("", |a| a.value()).to_string();
    let mut keys = std::collections::HashMap::new();
    for f in x.descendants().filter(|n| n.tag_name().name() == "file-entry") {
        let find = |s: &str| f.descendants().find(|n| n.tag_name().name() == s);
        let (Some(e), Some(a), Some(k)) = (find("encryption-data"), find("algorithm"), find("key-derivation")) else { continue };
        let b64 = |s: String| base64::engine::general_purpose::STANDARD.decode(s).map_err(|e| e.to_string());
        let (salt, iv) = (b64(at(k, "salt"))?, b64(at(a, "initialisation-vector"))?);
        let iv: [u8; 16] = iv.try_into().map_err(|_| "unknown encryption")?;
        let rounds = at(k, "iteration-count").parse::<u32>().unwrap_or(1024).min(1_000_000);
        let key = *keys.entry((salt.clone(), rounds)).or_insert_with(|| package_key(password, &salt, rounds));
        let path = at(f, "full-path");
        let Some(part) = list.iter_mut().find(|p| p.0 == path) else { continue };
        let mut v = vec![];
        let _ = flate2::read::DeflateDecoder::new(&cbc(&key, &iv, &part.1, false)[..]).read_to_end(&mut v);
        if b64(at(e, "checksum"))? != Sha256::digest(&v[..v.len().min(1024)]).to_vec() {
            return Err("wrong password".into());
        }
        part.1 = v;
    }
    list.retain(|e| e.0 != MANIFEST);
    pack(&list)
}

/// Locks a package with a password.
pub fn lock_package(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let mut list = entries(data)?;
    let salt = crate::util::random();
    let key = package_key(password, &salt, 1024);
    let e64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let mut m = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">"#);
    for (n, d) in list.iter_mut() {
        let open = n == "mimetype" || n == "version.xml" || n.starts_with("META-INF/") || n.ends_with(".hpf");
        if open {
            continue;
        }
        let sum = e64(&Sha256::digest(&d[..d.len().min(1024)]));
        let size = d.len();
        let mut z = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::default());
        z.write_all(d).map_err(|e| e.to_string())?;
        let mut v = z.finish().map_err(|e| e.to_string())?;
        v.resize(v.len().div_ceil(16) * 16, 0);
        let iv = crate::util::random();
        *d = cbc(&key, &iv, &v, true);
        let kind = if n.ends_with(".xml") { "application/xml".into() } else if n.ends_with(".txt") { "text/plain".into() } else { format!("image/{}", n.rsplit('.').next().unwrap_or("")) };
        m += &format!(r##"<odf:file-entry full-path="{}" media-type="{kind}" size="{size}"><odf:encryption-data checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" checksum="{sum}"><odf:algorithm algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" initialisation-vector="{}"/><odf:key-derivation key-derivation-name="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#pbkdf2" key-size="32" iteration-count="1024" salt="{}"/><odf:start-key-generation start-key-generation-name="http://www.w3.org/2000/09/xmldsig#sha256" key-size="32"/></odf:encryption-data></odf:file-entry>"##, crate::util::esc(n), e64(&iv), e64(&salt));
    }
    m += "</odf:manifest>";
    match list.iter_mut().find(|e| e.0 == MANIFEST) {
        Some(e) => e.1 = m.into_bytes(),
        None => list.push((MANIFEST.into(), m.into_bytes())),
    }
    pack(&list)
}
