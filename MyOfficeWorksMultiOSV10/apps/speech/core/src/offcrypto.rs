//! Password protection of OOXML packages ([MS-OFFCRYPTO]).
//!
//! * encrypt: Agile Encryption (4.4) — AES-256-CBC, SHA-512, spin count 100 000, data integrity
//!   HMAC, `\u{6}DataSpaces` storage, inside a compound file (see [`crate::cfb`]).
//! * decrypt: Agile Encryption (AES-128/192/256, SHA-1/256/384/512) and Standard Encryption
//!   (3.2 / 4.2: AES-ECB + SHA-1).
//!
//! Errors that the page reacts to start with a code: `E_PASSWORD_REQUIRED`, `E_PASSWORD_WRONG`.

use crate::cfb;
use aes::cipher::{generic_array::GenericArray, BlockDecrypt, BlockEncrypt, KeyInit};
use sha2::Digest;

pub const E_PASSWORD_REQUIRED: &str = "E_PASSWORD_REQUIRED";
pub const E_PASSWORD_WRONG: &str = "E_PASSWORD_WRONG";

const BK_VERIFIER_INPUT: [u8; 8] = [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79];
const BK_VERIFIER_VALUE: [u8; 8] = [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e];
const BK_KEY_VALUE: [u8; 8] = [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6];
const BK_HMAC_KEY: [u8; 8] = [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6];
const BK_HMAC_VALUE: [u8; 8] = [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33];
const SEGMENT: usize = 4096;
pub const SPIN: u32 = 100_000;

// ------------------------------------------------------------------------------------- primitives

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Hash {
    Sha1,
    Sha256,
    Sha384,
    Sha512,
}

impl Hash {
    fn from_name(n: &str) -> Option<Self> {
        Some(match n.to_ascii_uppercase().replace('-', "").as_str() {
            "SHA1" => Hash::Sha1,
            "SHA256" => Hash::Sha256,
            "SHA384" => Hash::Sha384,
            "SHA512" => Hash::Sha512,
            _ => return None,
        })
    }
    fn size(self) -> usize {
        match self {
            Hash::Sha1 => 20,
            Hash::Sha256 => 32,
            Hash::Sha384 => 48,
            Hash::Sha512 => 64,
        }
    }
    fn block(self) -> usize {
        match self {
            Hash::Sha1 | Hash::Sha256 => 64,
            _ => 128,
        }
    }
    pub fn digest(self, parts: &[&[u8]]) -> Vec<u8> {
        macro_rules! go {
            ($t:ty) => {{
                let mut h = <$t>::new();
                for p in parts {
                    h.update(p);
                }
                h.finalize().to_vec()
            }};
        }
        match self {
            Hash::Sha1 => go!(sha1::Sha1),
            Hash::Sha256 => go!(sha2::Sha256),
            Hash::Sha384 => go!(sha2::Sha384),
            Hash::Sha512 => go!(sha2::Sha512),
        }
    }
    pub fn hmac(self, key: &[u8], msg: &[u8]) -> Vec<u8> {
        let bs = self.block();
        let mut k = if key.len() > bs { self.digest(&[key]) } else { key.to_vec() };
        k.resize(bs, 0);
        let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
        let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
        let inner = self.digest(&[&ipad, msg]);
        self.digest(&[&opad, &inner])
    }
}

enum Aes {
    A128(aes::Aes128),
    A192(aes::Aes192),
    A256(aes::Aes256),
}

impl Aes {
    fn new(key: &[u8]) -> Result<Self, String> {
        Ok(match key.len() {
            16 => Aes::A128(aes::Aes128::new(GenericArray::from_slice(key))),
            24 => Aes::A192(aes::Aes192::new(GenericArray::from_slice(key))),
            32 => Aes::A256(aes::Aes256::new(GenericArray::from_slice(key))),
            n => return Err(format!("unsupported AES key size {n}")),
        })
    }
    fn enc(&self, b: &mut [u8]) {
        let blk = GenericArray::from_mut_slice(b);
        match self {
            Aes::A128(c) => c.encrypt_block(blk),
            Aes::A192(c) => c.encrypt_block(blk),
            Aes::A256(c) => c.encrypt_block(blk),
        }
    }
    fn dec(&self, b: &mut [u8]) {
        let blk = GenericArray::from_mut_slice(b);
        match self {
            Aes::A128(c) => c.decrypt_block(blk),
            Aes::A192(c) => c.decrypt_block(blk),
            Aes::A256(c) => c.decrypt_block(blk),
        }
    }
}

/// AES-CBC without padding (the input is zero-padded to 16 bytes).
pub fn cbc_encrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let c = Aes::new(key)?;
    let mut out = data.to_vec();
    out.resize(data.len().div_ceil(16).max(1) * 16, 0);
    let mut prev = [0u8; 16];
    prev.copy_from_slice(&iv[..16]);
    for blk in out.chunks_mut(16) {
        for i in 0..16 {
            blk[i] ^= prev[i];
        }
        c.enc(blk);
        prev.copy_from_slice(blk);
    }
    Ok(out)
}

pub fn cbc_decrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let c = Aes::new(key)?;
    let n = data.len() / 16 * 16;
    let mut out = data[..n].to_vec();
    let mut prev = [0u8; 16];
    prev.copy_from_slice(&iv[..16]);
    for blk in out.chunks_mut(16) {
        let mut cur = [0u8; 16];
        cur.copy_from_slice(blk);
        c.dec(blk);
        for i in 0..16 {
            blk[i] ^= prev[i];
        }
        prev = cur;
    }
    Ok(out)
}

fn ecb_decrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let c = Aes::new(key)?;
    let n = data.len() / 16 * 16;
    let mut out = data[..n].to_vec();
    for blk in out.chunks_mut(16) {
        c.dec(blk);
    }
    Ok(out)
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_encode(d: &[u8]) -> String {
    let mut s = String::with_capacity(d.len().div_ceil(3) * 4);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(B64[(n >> 18) as usize & 63] as char);
        s.push(B64[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    s
}

pub fn b64_decode(s: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let mut acc = 0u32;
    let mut bits = 0;
    for ch in s.bytes() {
        let v = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => continue,
        } as u32;
        acc = acc << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

/// Deterministic byte source from a seed (SHA-512 in counter mode).
pub struct Rng {
    seed: Vec<u8>,
    n: u64,
}

impl Rng {
    pub fn new(seed: &[u8]) -> Self {
        let mut s = seed.to_vec();
        if s.is_empty() {
            s = fallback_seed();
        }
        Rng { seed: s, n: 0 }
    }
    pub fn bytes(&mut self, len: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(len);
        while out.len() < len {
            self.n += 1;
            out.extend(Hash::Sha512.digest(&[&self.seed, &self.n.to_le_bytes()]));
        }
        out.truncate(len);
        out
    }
}

/// Native: OS-seeded hasher keys + time; wasm: the caller always passes a seed.
fn fallback_seed() -> Vec<u8> {
    use std::hash::{BuildHasher, Hasher};
    let mut v = Vec::new();
    for i in 0..4u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i);
        v.extend_from_slice(&h.finish().to_le_bytes());
    }
    #[cfg(not(target_arch = "wasm32"))]
    if let Ok(t) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        v.extend_from_slice(&t.as_nanos().to_le_bytes());
    }
    v
}

fn utf16(p: &str) -> Vec<u8> {
    p.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}

fn spun_hash(h: Hash, salt: &[u8], password: &str, spin: u32) -> Vec<u8> {
    let mut x = h.digest(&[salt, &utf16(password)]);
    for i in 0..spin {
        x = h.digest(&[&i.to_le_bytes(), &x]);
    }
    x
}

fn fit(mut v: Vec<u8>, n: usize, pad: u8) -> Vec<u8> {
    v.resize(n, pad);
    v
}

// ------------------------------------------------------------------------------------- encrypt

const DS_VERSION: &str = "\u{6}DataSpaces/Version";
const DS_MAP: &str = "\u{6}DataSpaces/DataSpaceMap";
const DS_INFO: &str = "\u{6}DataSpaces/DataSpaceInfo/StrongEncryptionDataSpace";
const DS_PRIMARY: &str = "\u{6}DataSpaces/TransformInfo/StrongEncryptionTransform/\u{6}Primary";

fn unicode_lp(s: &str, out: &mut Vec<u8>) {
    let u = utf16(s);
    out.extend_from_slice(&(u.len() as u32).to_le_bytes());
    out.extend_from_slice(&u);
    while out.len() % 4 != 0 {
        out.push(0);
    }
}

fn data_spaces() -> Vec<(String, Vec<u8>)> {
    // Version
    let mut ver = Vec::new();
    unicode_lp("Microsoft.Container.DataSpaces", &mut ver);
    for v in [1u16, 0, 1, 0, 1, 0] {
        ver.extend_from_slice(&v.to_le_bytes());
    }
    // DataSpaceMap: one entry mapping "EncryptedPackage" to "StrongEncryptionDataSpace"
    let mut entry = Vec::new();
    entry.extend_from_slice(&1u32.to_le_bytes()); // reference component count
    entry.extend_from_slice(&0u32.to_le_bytes()); // type: stream
    unicode_lp("EncryptedPackage", &mut entry);
    unicode_lp("StrongEncryptionDataSpace", &mut entry);
    let mut map = Vec::new();
    map.extend_from_slice(&8u32.to_le_bytes());
    map.extend_from_slice(&1u32.to_le_bytes());
    map.extend_from_slice(&((entry.len() + 4) as u32).to_le_bytes());
    map.extend_from_slice(&entry);
    // DataSpaceDefinition
    let mut def = Vec::new();
    def.extend_from_slice(&8u32.to_le_bytes());
    def.extend_from_slice(&1u32.to_le_bytes());
    unicode_lp("StrongEncryptionTransform", &mut def);
    // TransformInfoHeader + EncryptionTransformInfo
    let mut tr = Vec::new();
    let mut hdr = Vec::new();
    hdr.extend_from_slice(&1u32.to_le_bytes()); // transform type
    unicode_lp("{FF9A3F03-56EF-4613-BDD5-5A41C1D07246}", &mut hdr);
    unicode_lp("Microsoft.Container.EncryptionTransform", &mut hdr);
    for v in [1u16, 0, 1, 0, 1, 0] {
        hdr.extend_from_slice(&v.to_le_bytes());
    }
    tr.extend_from_slice(&((hdr.len() + 4) as u32).to_le_bytes());
    tr.extend_from_slice(&hdr);
    tr.extend_from_slice(&0u32.to_le_bytes()); // EncryptionName: empty UTF-8 LP
    tr.extend_from_slice(&0u32.to_le_bytes()); // EncryptionBlockSize
    tr.extend_from_slice(&0u32.to_le_bytes()); // CipherMode
    tr.extend_from_slice(&4u32.to_le_bytes()); // Reserved
    vec![(DS_VERSION.into(), ver), (DS_MAP.into(), map), (DS_INFO.into(), def), (DS_PRIMARY.into(), tr)]
}

/// Encrypts an OOXML package with a password (Agile Encryption, AES-256 / SHA-512).
pub fn encrypt(package: &[u8], password: &str, seed: &[u8]) -> Result<Vec<u8>, String> {
    encrypt_with_spin(package, password, seed, SPIN)
}

pub fn encrypt_with_spin(package: &[u8], password: &str, seed: &[u8], spin: u32) -> Result<Vec<u8>, String> {
    let h = Hash::Sha512;
    let mut rng = Rng::new(&[seed, package.get(..64).unwrap_or(package)].concat());
    let key_salt = rng.bytes(16);
    let pw_salt = rng.bytes(16);
    let secret = rng.bytes(32);
    let verifier = rng.bytes(16);
    let hmac_key = rng.bytes(64);

    // EncryptedPackage
    let mut ep = Vec::with_capacity(package.len() + 32);
    ep.extend_from_slice(&(package.len() as u64).to_le_bytes());
    for (i, seg) in package.chunks(SEGMENT).enumerate() {
        let iv = fit(h.digest(&[&key_salt, &(i as u32).to_le_bytes()]), 16, 0x36);
        ep.extend(cbc_encrypt(&secret, &iv, seg)?);
    }
    // data integrity
    let iv_hk = fit(h.digest(&[&key_salt, &BK_HMAC_KEY]), 16, 0x36);
    let enc_hmac_key = cbc_encrypt(&secret, &iv_hk, &hmac_key)?;
    let hmac_val = h.hmac(&hmac_key, &ep);
    let iv_hv = fit(h.digest(&[&key_salt, &BK_HMAC_VALUE]), 16, 0x36);
    let enc_hmac_val = cbc_encrypt(&secret, &iv_hv, &hmac_val)?;
    // password key encryptor
    let base = spun_hash(h, &pw_salt, password, spin);
    let kd = |bk: &[u8]| fit(h.digest(&[&base, bk]), 32, 0x36);
    let enc_vi = cbc_encrypt(&kd(&BK_VERIFIER_INPUT), &pw_salt, &verifier)?;
    let enc_vh = cbc_encrypt(&kd(&BK_VERIFIER_VALUE), &pw_salt, &h.digest(&[&verifier]))?;
    let enc_kv = cbc_encrypt(&kd(&BK_KEY_VALUE), &pw_salt, &secret)?;
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<encryption xmlns=\"http://schemas.microsoft.com/office/2006/encryption\" xmlns:p=\"http://schemas.microsoft.com/office/2006/keyEncryptor/password\" xmlns:c=\"http://schemas.microsoft.com/office/2006/keyEncryptor/certificate\"><keyData saltSize=\"16\" blockSize=\"16\" keyBits=\"256\" hashSize=\"64\" cipherAlgorithm=\"AES\" cipherChaining=\"ChainingModeCBC\" hashAlgorithm=\"SHA512\" saltValue=\"{}\"/><dataIntegrity encryptedHmacKey=\"{}\" encryptedHmacValue=\"{}\"/><keyEncryptors><keyEncryptor uri=\"http://schemas.microsoft.com/office/2006/keyEncryptor/password\"><p:encryptedKey spinCount=\"{spin}\" saltSize=\"16\" blockSize=\"16\" keyBits=\"256\" hashSize=\"64\" cipherAlgorithm=\"AES\" cipherChaining=\"ChainingModeCBC\" hashAlgorithm=\"SHA512\" saltValue=\"{}\" encryptedVerifierHashInput=\"{}\" encryptedVerifierHashValue=\"{}\" encryptedKeyValue=\"{}\"/></keyEncryptor></keyEncryptors></encryption>",
        b64_encode(&key_salt),
        b64_encode(&enc_hmac_key),
        b64_encode(&enc_hmac_val),
        b64_encode(&pw_salt),
        b64_encode(&enc_vi),
        b64_encode(&enc_vh),
        b64_encode(&enc_kv)
    );
    let mut info = Vec::new();
    info.extend_from_slice(&4u16.to_le_bytes());
    info.extend_from_slice(&4u16.to_le_bytes());
    info.extend_from_slice(&0x40u32.to_le_bytes());
    info.extend_from_slice(xml.as_bytes());
    let mut streams = data_spaces();
    streams.push(("EncryptionInfo".into(), info));
    streams.push(("EncryptedPackage".into(), ep));
    Ok(cfb::write(&streams))
}

// ------------------------------------------------------------------------------------- decrypt

/// True when a compound file holds an encrypted OOXML package.
pub fn is_encrypted_package(c: &cfb::Cfb) -> bool {
    c.has("EncryptionInfo") && c.has("EncryptedPackage")
}

fn attr<'a>(xml: &'a str, tag: &str, name: &str) -> Option<String> {
    // tag may be prefixed (p:encryptedKey) or not
    let mut from = 0;
    while let Some(i) = xml[from..].find(tag) {
        let st = from + i;
        let before = xml[..st].chars().last();
        let ok_start = matches!(before, Some('<') | Some(':'));
        let after = xml[st + tag.len()..].chars().next();
        if ok_start && matches!(after, Some(' ') | Some('\t') | Some('\r') | Some('\n') | Some('/') | Some('>')) {
            let end = xml[st..].find('>').map(|e| st + e).unwrap_or(xml.len());
            let el = &xml[st..end];
            let key = format!(" {name}=\"");
            let key2 = format!("\n{name}=\"");
            let p = el.find(&key).or_else(|| el.find(&key2))?;
            let v = &el[p + key.len()..];
            let q = v.find('"')?;
            return Some(crate::xml::decode_entities(&v[..q]));
        }
        from = st + tag.len();
    }
    None
}

/// Decrypts the `EncryptedPackage` of a compound file. `password` None → E_PASSWORD_REQUIRED.
pub fn decrypt(c: &cfb::Cfb, password: Option<&str>) -> Result<Vec<u8>, String> {
    let info = c.get("EncryptionInfo").ok_or("no EncryptionInfo")?;
    let pkg = c.get("EncryptedPackage").ok_or("no EncryptedPackage")?;
    let Some(password) = password else {
        return Err(format!("{E_PASSWORD_REQUIRED}: this presentation is protected with a password"));
    };
    if info.len() < 8 || pkg.len() < 8 {
        return Err("damaged encryption info".into());
    }
    let major = u16::from_le_bytes([info[0], info[1]]);
    let minor = u16::from_le_bytes([info[2], info[3]]);
    let size = u64::from_le_bytes(pkg[..8].try_into().unwrap()) as usize;
    let body = &pkg[8..];
    if major == 4 && minor == 4 {
        let xml = String::from_utf8_lossy(&info[8..]).into_owned();
        let kd_salt = b64_decode(&attr(&xml, "keyData", "saltValue").ok_or("keyData")?);
        let kd_hash = Hash::from_name(&attr(&xml, "keyData", "hashAlgorithm").unwrap_or("SHA1".into())).ok_or("unsupported hash")?;
        let kd_bits: usize = attr(&xml, "keyData", "keyBits").and_then(|v| v.parse().ok()).unwrap_or(256);
        let kd_block: usize = attr(&xml, "keyData", "blockSize").and_then(|v| v.parse().ok()).unwrap_or(16);
        let ek = "encryptedKey";
        let pw_salt = b64_decode(&attr(&xml, ek, "saltValue").ok_or("no password key encryptor (certificate-only files are not supported)")?);
        let h = Hash::from_name(&attr(&xml, ek, "hashAlgorithm").unwrap_or("SHA1".into())).ok_or("unsupported hash")?;
        let bits: usize = attr(&xml, ek, "keyBits").and_then(|v| v.parse().ok()).unwrap_or(256);
        let spin: u32 = attr(&xml, ek, "spinCount").and_then(|v| v.parse().ok()).unwrap_or(SPIN);
        let hsize: usize = attr(&xml, ek, "hashSize").and_then(|v| v.parse().ok()).unwrap_or(h.size());
        if attr(&xml, ek, "cipherAlgorithm").map(|a| !a.eq_ignore_ascii_case("AES")).unwrap_or(false) {
            return Err("unsupported cipher (only AES is supported)".into());
        }
        let base = spun_hash(h, &pw_salt, password, spin);
        let kd = |bk: &[u8]| fit(h.digest(&[&base, bk]), bits / 8, 0x36);
        let iv = fit(pw_salt.clone(), 16, 0x36);
        let vi = cbc_decrypt(&kd(&BK_VERIFIER_INPUT), &iv, &b64_decode(&attr(&xml, ek, "encryptedVerifierHashInput").unwrap_or_default()))?;
        let vh = cbc_decrypt(&kd(&BK_VERIFIER_VALUE), &iv, &b64_decode(&attr(&xml, ek, "encryptedVerifierHashValue").unwrap_or_default()))?;
        let salt_size: usize = attr(&xml, ek, "saltSize").and_then(|v| v.parse().ok()).unwrap_or(16);
        let calc = h.digest(&[&vi[..salt_size.min(vi.len())]]);
        if vh.len() < hsize.min(calc.len()) || calc[..hsize.min(calc.len())] != vh[..hsize.min(calc.len())] {
            return Err(format!("{E_PASSWORD_WRONG}: the password is not correct"));
        }
        let secret = cbc_decrypt(&kd(&BK_KEY_VALUE), &iv, &b64_decode(&attr(&xml, ek, "encryptedKeyValue").unwrap_or_default()))?;
        let secret = &secret[..(kd_bits / 8).min(secret.len())];
        let mut out = Vec::with_capacity(size + SEGMENT);
        for (i, seg) in body.chunks(SEGMENT).enumerate() {
            let iv = fit(kd_hash.digest(&[&kd_salt, &(i as u32).to_le_bytes()]), kd_block, 0x36);
            out.extend(cbc_decrypt(secret, &iv, seg)?);
            if out.len() >= size {
                break;
            }
        }
        out.truncate(size);
        return Ok(out);
    }
    if (major == 3 || major == 4) && minor == 2 {
        // Standard Encryption: header (size-prefixed) then verifier
        let hsize = u32::from_le_bytes(info[8..12].try_into().unwrap()) as usize;
        let h = info.get(12..12 + hsize).ok_or("damaged encryption header")?;
        let key_bits = u32::from_le_bytes(h[16..20].try_into().unwrap()) as usize;
        let v = &info[12 + hsize..];
        if v.len() < 4 + 16 + 16 + 4 + 32 {
            return Err("damaged encryption verifier".into());
        }
        let salt = &v[4..20];
        let enc_verifier = &v[20..36];
        let vh_size = u32::from_le_bytes(v[36..40].try_into().unwrap()) as usize;
        let enc_vh = &v[40..40 + 32];
        // key derivation [MS-OFFCRYPTO] 2.3.4.7
        let hh = Hash::Sha1;
        let mut x = hh.digest(&[salt, &utf16(password)]);
        for i in 0..50_000u32 {
            x = hh.digest(&[&i.to_le_bytes(), &x]);
        }
        let hfinal = hh.digest(&[&x, &0u32.to_le_bytes()]);
        let mut b1 = vec![0x36u8; 64];
        let mut b2 = vec![0x5cu8; 64];
        for i in 0..hfinal.len() {
            b1[i] ^= hfinal[i];
            b2[i] ^= hfinal[i];
        }
        let mut dk = hh.digest(&[&b1]);
        dk.extend(hh.digest(&[&b2]));
        let key = &dk[..key_bits / 8];
        let ver = ecb_decrypt(key, enc_verifier)?;
        let vhash = ecb_decrypt(key, enc_vh)?;
        let calc = hh.digest(&[&ver]);
        if calc[..vh_size.min(20)] != vhash[..vh_size.min(20)] {
            return Err(format!("{E_PASSWORD_WRONG}: the password is not correct"));
        }
        let mut out = ecb_decrypt(key, body)?;
        out.truncate(size);
        return Ok(out);
    }
    Err(format!("unsupported encryption version {major}.{minor}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sha_and_hmac_vectors() {
        let d = Hash::Sha512.digest(&[b"abc"]);
        assert_eq!(&d[..4], &[0xdd, 0xaf, 0x35, 0xa1]);
        // RFC 4231 test case 2
        let m = Hash::Sha512.hmac(b"Jefe", b"what do ya want for nothing?");
        assert_eq!(&m[..4], &[0x16, 0x4b, 0x7a, 0x7b]);
    }
    #[test]
    fn base64_round_trip() {
        for n in 0..20 {
            let v: Vec<u8> = (0..n).map(|i| (i * 37) as u8).collect();
            assert_eq!(b64_decode(&b64_encode(&v)), v);
        }
        assert_eq!(b64_encode(b"Man"), "TWFu");
    }
    #[test]
    fn encrypt_decrypt_round_trip() {
        let pkg: Vec<u8> = (0..10_000u32).map(|i| (i % 253) as u8).collect();
        let enc = encrypt_with_spin(&pkg, "pässword", b"seed", 1000).unwrap();
        let c = cfb::read(&enc).unwrap();
        assert!(is_encrypted_package(&c));
        assert_eq!(decrypt(&c, Some("pässword")).unwrap(), pkg);
        assert!(decrypt(&c, Some("wrong")).unwrap_err().starts_with(E_PASSWORD_WRONG));
        assert!(decrypt(&c, None).unwrap_err().starts_with(E_PASSWORD_REQUIRED));
    }
}
