//! Password protection of word-processor files.
//!
//! - **Encryption** of a docx (ECMA-376 agile encryption: AES-256 in CBC mode, SHA-512 key
//!   derivation with 100 000 rounds, an HMAC over the package). The encrypted file is a compound file
//!   holding `EncryptionInfo`, `EncryptedPackage` and the data-space streams. Reading also takes the
//!   older standard encryption (AES-128, SHA-1).
//! - **Restrict editing**: the password hash a docx keeps in `w:documentProtection` (SHA-512 with a
//!   salt and a spin count).

use aes::cipher::{block_padding::NoPadding, BlockDecrypt, BlockDecryptMut, BlockEncryptMut, KeyInit, KeyIvInit};
use base64::Engine as _;
use hmac::Mac;
use sha2::{Digest, Sha512};
use std::io::{Read, Write};

/// The error an encrypted file gives without (or with a wrong) password: the page asks for one.
pub const NEED_PASSWORD: &str = "PASSWORD_REQUIRED";
pub const WRONG_PASSWORD: &str = "PASSWORD_WRONG";

const SEGMENT: usize = 4096;
const SPIN: u32 = 100_000;
const BLOCK_VERIFIER_INPUT: [u8; 8] = [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79];
const BLOCK_VERIFIER_VALUE: [u8; 8] = [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e];
const BLOCK_KEY: [u8; 8] = [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6];
const BLOCK_HMAC_KEY: [u8; 8] = [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6];
const BLOCK_HMAC_VALUE: [u8; 8] = [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33];

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn utf16(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

/// Bytes nobody can guess without the inputs: SHA-512 in counter mode over the seed, the clock (where
/// there is one) and a counter that differs on every call.
pub fn random_bytes(seed: &[u8], n: usize) -> Vec<u8> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0x9e37_79b9_7f4a_7c15);
    let count = COUNTER.fetch_add(0x2545_f491_4f6c_dd1d, Ordering::Relaxed);
    let mut base = Sha512::new();
    base.update(seed);
    base.update(count.to_le_bytes());
    #[cfg(not(target_arch = "wasm32"))]
    if let Ok(now) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        base.update(now.as_nanos().to_le_bytes());
    }
    let stack = 0u8;
    base.update((&stack as *const u8 as usize).to_le_bytes());
    let base = base.finalize();
    let mut out = Vec::with_capacity(n);
    let mut i = 0u32;
    while out.len() < n {
        let mut h = Sha512::new();
        h.update(base);
        h.update(i.to_le_bytes());
        out.extend_from_slice(&h.finalize());
        i += 1;
    }
    out.truncate(n);
    out
}

/// H0 = H(salt + password), Hn = H(n + Hn-1): the agile key's hash (and the protection hash's, with the iterator after).
fn spun_hash(salt: &[u8], password: &str, spin: u32, iterator_first: bool) -> Vec<u8> {
    let mut h = Sha512::new();
    h.update(salt);
    h.update(utf16(password));
    let mut hash = h.finalize().to_vec();
    for i in 0..spin {
        let mut h = Sha512::new();
        if iterator_first {
            h.update(i.to_le_bytes());
            h.update(&hash);
        } else {
            h.update(&hash);
            h.update(i.to_le_bytes());
        }
        hash = h.finalize().to_vec();
    }
    hash
}

fn derive(hash: &[u8], block: &[u8], bytes: usize) -> Vec<u8> {
    let mut h = Sha512::new();
    h.update(hash);
    h.update(block);
    let mut key = h.finalize().to_vec();
    key.resize(bytes, 0x36);
    key
}

fn iv_for(salt: &[u8], block: &[u8]) -> Vec<u8> {
    let mut h = Sha512::new();
    h.update(salt);
    h.update(block);
    h.finalize()[..16].to_vec()
}

fn cbc_encrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Vec<u8> {
    let mut buf = data.to_vec();
    buf.resize(data.len().div_ceil(16) * 16, 0);
    let len = buf.len();
    match key.len() {
        32 => cbc::Encryptor::<aes::Aes256>::new_from_slices(key, iv).expect("key").encrypt_padded_mut::<NoPadding>(&mut buf, len).expect("blocks").to_vec(),
        24 => cbc::Encryptor::<aes::Aes192>::new_from_slices(key, iv).expect("key").encrypt_padded_mut::<NoPadding>(&mut buf, len).expect("blocks").to_vec(),
        _ => cbc::Encryptor::<aes::Aes128>::new_from_slices(key, iv).expect("key").encrypt_padded_mut::<NoPadding>(&mut buf, len).expect("blocks").to_vec(),
    }
}

fn cbc_decrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let mut buf = data[..data.len() / 16 * 16].to_vec();
    let bad = |_| "the file is damaged".to_string();
    Ok(match key.len() {
        32 => cbc::Decryptor::<aes::Aes256>::new_from_slices(key, iv).map_err(|_| "bad key")?.decrypt_padded_mut::<NoPadding>(&mut buf).map_err(bad)?.to_vec(),
        24 => cbc::Decryptor::<aes::Aes192>::new_from_slices(key, iv).map_err(|_| "bad key")?.decrypt_padded_mut::<NoPadding>(&mut buf).map_err(bad)?.to_vec(),
        16 => cbc::Decryptor::<aes::Aes128>::new_from_slices(key, iv).map_err(|_| "bad key")?.decrypt_padded_mut::<NoPadding>(&mut buf).map_err(bad)?.to_vec(),
        _ => return Err("an unknown key size".into()),
    })
}

/// A length-prefixed UTF-16 string padded to 4 bytes (the data-space streams' strings).
fn lp_p4(out: &mut Vec<u8>, text: &str) {
    let bytes = utf16(text);
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(&bytes);
    while out.len() % 4 != 0 {
        out.push(0);
    }
}

fn data_spaces() -> Vec<(&'static str, Vec<u8>)> {
    let mut version = Vec::new();
    lp_p4(&mut version, "Microsoft.Container.DataSpaces");
    for _ in 0..3 {
        version.extend_from_slice(&1u16.to_le_bytes());
        version.extend_from_slice(&0u16.to_le_bytes());
    }
    let mut entry = Vec::new();
    entry.extend_from_slice(&1u32.to_le_bytes());
    entry.extend_from_slice(&0u32.to_le_bytes());
    lp_p4(&mut entry, "EncryptedPackage");
    lp_p4(&mut entry, "StrongEncryptionDataSpace");
    let mut map = Vec::new();
    map.extend_from_slice(&8u32.to_le_bytes());
    map.extend_from_slice(&1u32.to_le_bytes());
    map.extend_from_slice(&(entry.len() as u32 + 4).to_le_bytes());
    map.extend_from_slice(&entry);
    let mut info = Vec::new();
    info.extend_from_slice(&8u32.to_le_bytes());
    info.extend_from_slice(&1u32.to_le_bytes());
    lp_p4(&mut info, "StrongEncryptionTransform");
    let mut primary = Vec::new();
    let mut id = Vec::new();
    lp_p4(&mut id, "{FF9A3F03-56EF-4613-BDD5-5A41C1D07246}");
    primary.extend_from_slice(&(8 + id.len() as u32).to_le_bytes());
    primary.extend_from_slice(&1u32.to_le_bytes());
    primary.extend_from_slice(&id);
    lp_p4(&mut primary, "Microsoft.Container.EncryptionTransform");
    for _ in 0..3 {
        primary.extend_from_slice(&1u16.to_le_bytes());
        primary.extend_from_slice(&0u16.to_le_bytes());
    }
    primary.extend_from_slice(&0u32.to_le_bytes()); // no encryption name
    primary.extend_from_slice(&0u32.to_le_bytes()); // block size
    primary.extend_from_slice(&0u32.to_le_bytes()); // cipher mode
    primary.extend_from_slice(&4u32.to_le_bytes()); // reserved
    vec![
        ("/\u{6}DataSpaces/Version", version),
        ("/\u{6}DataSpaces/DataSpaceMap", map),
        ("/\u{6}DataSpaces/DataSpaceInfo/StrongEncryptionDataSpace", info),
        ("/\u{6}DataSpaces/TransformInfo/StrongEncryptionTransform/\u{6}Primary", primary),
    ]
}

/// Encrypts a package (the docx's ZIP bytes) with a password: the compound file a word processor opens.
pub fn encrypt(package: &[u8], password: &str) -> crate::util::Result<Vec<u8>> {
    let mut seed = utf16(password);
    seed.extend_from_slice(&Sha512::digest(package));
    let random = random_bytes(&seed, 16 + 16 + 32 + 16 + 64);
    let (key_salt, password_salt) = (&random[0..16], &random[16..32]);
    let secret = &random[32..64];
    let verifier = &random[64..80];
    let hmac_key = &random[80..144];

    // The package, 4096 bytes a segment, each with its own IV.
    let mut encrypted = (package.len() as u64).to_le_bytes().to_vec();
    for (i, chunk) in package.chunks(SEGMENT).enumerate() {
        encrypted.extend(cbc_encrypt(secret, &iv_for(key_salt, &(i as u32).to_le_bytes()), chunk));
    }
    // The data integrity: an HMAC of the whole stream, its key and value encrypted with the secret key.
    let mut mac = <hmac::Hmac<Sha512> as Mac>::new_from_slice(hmac_key).map_err(|e| e.to_string())?;
    mac.update(&encrypted);
    let hmac_value = mac.finalize().into_bytes();
    let encrypted_hmac_key = cbc_encrypt(secret, &iv_for(key_salt, &BLOCK_HMAC_KEY), hmac_key);
    let encrypted_hmac_value = cbc_encrypt(secret, &iv_for(key_salt, &BLOCK_HMAC_VALUE), &hmac_value);

    // The password's key encryptor.
    let hash = spun_hash(password_salt, password, SPIN, true);
    let verifier_input = cbc_encrypt(&derive(&hash, &BLOCK_VERIFIER_INPUT, 32), password_salt, verifier);
    let verifier_value = cbc_encrypt(&derive(&hash, &BLOCK_VERIFIER_VALUE, 32), password_salt, &Sha512::digest(verifier));
    let key_value = cbc_encrypt(&derive(&hash, &BLOCK_KEY, 32), password_salt, secret);

    let common = r#"blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512""#;
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password" xmlns:c="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate"><keyData saltSize="16" {common} saltValue="{}"/><dataIntegrity encryptedHmacKey="{}" encryptedHmacValue="{}"/><keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="{SPIN}" saltSize="16" {common} saltValue="{}" encryptedVerifierHashInput="{}" encryptedVerifierHashValue="{}" encryptedKeyValue="{}"/></keyEncryptor></keyEncryptors></encryption>"#,
        b64().encode(key_salt),
        b64().encode(&encrypted_hmac_key),
        b64().encode(&encrypted_hmac_value),
        b64().encode(password_salt),
        b64().encode(&verifier_input),
        b64().encode(&verifier_value),
        b64().encode(&key_value),
    );
    let mut info = Vec::new();
    info.extend_from_slice(&4u16.to_le_bytes());
    info.extend_from_slice(&4u16.to_le_bytes());
    info.extend_from_slice(&0x40u32.to_le_bytes());
    info.extend_from_slice(xml.as_bytes());

    let mut cfb = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    for storage in ["/\u{6}DataSpaces", "/\u{6}DataSpaces/DataSpaceInfo", "/\u{6}DataSpaces/TransformInfo", "/\u{6}DataSpaces/TransformInfo/StrongEncryptionTransform"] {
        cfb.create_storage(storage).map_err(|e| e.to_string())?;
    }
    let mut streams = data_spaces();
    streams.push(("/EncryptionInfo", info));
    streams.push(("/EncryptedPackage", encrypted));
    for (path, data) in streams {
        let mut stream = cfb.create_stream(path).map_err(|e| e.to_string())?;
        stream.write_all(&data).map_err(|e| e.to_string())?;
    }
    cfb.flush().map_err(|e| e.to_string())?;
    Ok(cfb.into_inner().into_inner())
}

/// Whether the bytes are an encrypted package (a compound file with EncryptionInfo and EncryptedPackage).
pub fn is_encrypted(bytes: &[u8]) -> bool {
    if !bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
        return false;
    }
    cfb::CompoundFile::open(std::io::Cursor::new(bytes)).is_ok_and(|c| c.exists("/EncryptionInfo") && c.exists("/EncryptedPackage"))
}

fn stream(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    cfb.open_stream(name).ok()?.read_to_end(&mut out).ok()?;
    Some(out)
}

/// The package inside an encrypted file, or WRONG_PASSWORD.
pub fn decrypt(bytes: &[u8], password: &str) -> crate::util::Result<Vec<u8>> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let info = stream(&mut cfb, "/EncryptionInfo").ok_or("no encryption information")?;
    let package = stream(&mut cfb, "/EncryptedPackage").ok_or("no encrypted package")?;
    if info.len() < 8 || package.len() < 8 {
        return Err("the file is damaged".into());
    }
    let major = u16::from_le_bytes([info[0], info[1]]);
    let minor = u16::from_le_bytes([info[2], info[3]]);
    let size = u64::from_le_bytes(package[..8].try_into().unwrap_or([0; 8])) as usize;
    let out = if major == 4 && minor == 4 {
        decrypt_agile(&info[8..], &package, password)?
    } else if matches!(major, 2..=4) && minor == 2 {
        decrypt_standard(&info, &package, password)?
    } else {
        return Err(format!("this kind of encryption ({major}.{minor}) cannot be opened"));
    };
    if out.len() < size {
        return Err("the file is damaged".into());
    }
    Ok(out[..size].to_vec())
}

fn decrypt_agile(xml: &[u8], package: &[u8], password: &str) -> crate::util::Result<Vec<u8>> {
    let text = String::from_utf8_lossy(xml).trim_start_matches('\u{feff}').to_string();
    let doc = roxmltree::Document::parse(&text).map_err(|e| e.to_string())?;
    let key_data = doc.descendants().find(|n| n.has_tag_name("keyData")).ok_or("no key data")?;
    let encrypted_key = doc.descendants().find(|n| n.tag_name().name() == "encryptedKey" && n.attribute("encryptedKeyValue").is_some()).ok_or("only password encryption can be opened")?;
    let get = |n: roxmltree::Node, name: &str| -> crate::util::Result<Vec<u8>> { b64().decode(n.attribute(name).unwrap_or("")).map_err(|e| e.to_string()) };
    let hash_alg = encrypted_key.attribute("hashAlgorithm").unwrap_or("SHA1");
    if hash_alg != "SHA512" {
        return decrypt_agile_sha1(key_data, encrypted_key, package, password);
    }
    let key_bits: usize = encrypted_key.attribute("keyBits").and_then(|v| v.parse().ok()).unwrap_or(256);
    let spin: u32 = encrypted_key.attribute("spinCount").and_then(|v| v.parse().ok()).unwrap_or(SPIN);
    let salt = get(encrypted_key, "saltValue")?;
    let hash = spun_hash(&salt, password, spin, true);
    let verifier = cbc_decrypt(&derive(&hash, &BLOCK_VERIFIER_INPUT, key_bits / 8), &salt, &get(encrypted_key, "encryptedVerifierHashInput")?)?;
    let verifier_hash = cbc_decrypt(&derive(&hash, &BLOCK_VERIFIER_VALUE, key_bits / 8), &salt, &get(encrypted_key, "encryptedVerifierHashValue")?)?;
    if Sha512::digest(&verifier[..16.min(verifier.len())]).as_slice() != &verifier_hash[..64.min(verifier_hash.len())] {
        return Err(WRONG_PASSWORD.into());
    }
    let secret = cbc_decrypt(&derive(&hash, &BLOCK_KEY, key_bits / 8), &salt, &get(encrypted_key, "encryptedKeyValue")?)?;
    let data_bits: usize = key_data.attribute("keyBits").and_then(|v| v.parse().ok()).unwrap_or(256);
    let secret = &secret[..(data_bits / 8).min(secret.len())];
    let key_salt = get(key_data, "saltValue")?;
    let mut out = Vec::with_capacity(package.len());
    for (i, chunk) in package[8..].chunks(SEGMENT).enumerate() {
        let mut h = Sha512::new();
        h.update(&key_salt);
        h.update((i as u32).to_le_bytes());
        out.extend(cbc_decrypt(secret, &h.finalize()[..16], chunk)?);
    }
    Ok(out)
}

/// Agile encryption with SHA-1 (some writers use it with AES-128).
fn decrypt_agile_sha1(key_data: roxmltree::Node, encrypted_key: roxmltree::Node, package: &[u8], password: &str) -> crate::util::Result<Vec<u8>> {
    use sha1::Sha1;
    let get = |n: roxmltree::Node, name: &str| -> crate::util::Result<Vec<u8>> { b64().decode(n.attribute(name).unwrap_or("")).map_err(|e| e.to_string()) };
    let key_bits: usize = encrypted_key.attribute("keyBits").and_then(|v| v.parse().ok()).unwrap_or(128);
    let spin: u32 = encrypted_key.attribute("spinCount").and_then(|v| v.parse().ok()).unwrap_or(SPIN);
    let salt = get(encrypted_key, "saltValue")?;
    let mut h = Sha1::new();
    h.update(&salt);
    h.update(utf16(password));
    let mut hash = h.finalize().to_vec();
    for i in 0..spin {
        let mut h = Sha1::new();
        h.update(i.to_le_bytes());
        h.update(&hash);
        hash = h.finalize().to_vec();
    }
    let key = |block: &[u8]| {
        let mut h = Sha1::new();
        h.update(&hash);
        h.update(block);
        let mut k = h.finalize().to_vec();
        k.resize(key_bits / 8, 0x36);
        k
    };
    let verifier = cbc_decrypt(&key(&BLOCK_VERIFIER_INPUT), &salt, &get(encrypted_key, "encryptedVerifierHashInput")?)?;
    let verifier_hash = cbc_decrypt(&key(&BLOCK_VERIFIER_VALUE), &salt, &get(encrypted_key, "encryptedVerifierHashValue")?)?;
    if Sha1::digest(&verifier[..16.min(verifier.len())]).as_slice() != &verifier_hash[..20.min(verifier_hash.len())] {
        return Err(WRONG_PASSWORD.into());
    }
    let secret = cbc_decrypt(&key(&BLOCK_KEY), &salt, &get(encrypted_key, "encryptedKeyValue")?)?;
    let secret = &secret[..(key_bits / 8).min(secret.len())];
    let key_salt = get(key_data, "saltValue")?;
    let mut out = Vec::new();
    for (i, chunk) in package[8..].chunks(SEGMENT).enumerate() {
        let mut h = Sha1::new();
        h.update(&key_salt);
        h.update((i as u32).to_le_bytes());
        out.extend(cbc_decrypt(secret, &h.finalize()[..16], chunk)?);
    }
    Ok(out)
}

/// Standard encryption (AES-128 with SHA-1, ECB): the older writers' form.
fn decrypt_standard(info: &[u8], package: &[u8], password: &str) -> crate::util::Result<Vec<u8>> {
    use sha1::Sha1;
    let u32_at = |i: usize| info.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0) as usize;
    let header_size = u32_at(8);
    let key_bits = u32_at(12 + 16).max(128);
    let v = 12 + header_size;
    let salt_size = u32_at(v);
    let salt = info.get(v + 4..v + 4 + salt_size).ok_or("the file is damaged")?;
    let enc_verifier = info.get(v + 4 + salt_size..v + 20 + salt_size).ok_or("the file is damaged")?;
    let enc_hash = info.get(v + 24 + salt_size..v + 56 + salt_size).ok_or("the file is damaged")?;
    let mut h = Sha1::new();
    h.update(salt);
    h.update(utf16(password));
    let mut hash = h.finalize().to_vec();
    for i in 0..50_000u32 {
        let mut h = Sha1::new();
        h.update(i.to_le_bytes());
        h.update(&hash);
        hash = h.finalize().to_vec();
    }
    let mut h = Sha1::new();
    h.update(&hash);
    h.update(0u32.to_le_bytes());
    let final_hash = h.finalize();
    let mut x1 = [0x36u8; 64];
    let mut x2 = [0x5cu8; 64];
    for (i, b) in final_hash.iter().enumerate() {
        x1[i] ^= b;
        x2[i] ^= b;
    }
    let mut derived = Sha1::digest(x1).to_vec();
    derived.extend_from_slice(&Sha1::digest(x2));
    let key = &derived[..key_bits / 8];
    let ecb = |data: &[u8]| -> crate::util::Result<Vec<u8>> {
        let mut out = data[..data.len() / 16 * 16].to_vec();
        macro_rules! run {
            ($c:ty) => {{
                let cipher = <$c>::new_from_slice(key).map_err(|_| "bad key")?;
                for block in out.chunks_mut(16) {
                    cipher.decrypt_block(aes::cipher::generic_array::GenericArray::from_mut_slice(block));
                }
            }};
        }
        match key.len() {
            32 => run!(aes::Aes256),
            24 => run!(aes::Aes192),
            _ => run!(aes::Aes128),
        }
        Ok(out)
    };
    let verifier = ecb(enc_verifier)?;
    let verifier_hash = ecb(enc_hash)?;
    if Sha1::digest(&verifier).as_slice() != &verifier_hash[..20] {
        return Err(WRONG_PASSWORD.into());
    }
    ecb(&package[8..])
}

// ───────────────────────── restrict editing

/// A protection hash for a password: (hash, salt) in base64, SHA-512 with `spin` rounds.
pub fn protection_hash(password: &str, salt: Option<&[u8]>, spin: u32) -> (String, String) {
    let salt = salt.map(<[u8]>::to_vec).unwrap_or_else(|| random_bytes(&utf16(password), 16));
    let hash = spun_hash(&salt, password, spin, false);
    (b64().encode(hash), b64().encode(salt))
}

/// Sets or lifts the protection: `mode` "" lifts it (the password must match the one it was set with).
pub fn protect(p: &crate::model::Protection, mode: &str, password: &str) -> crate::util::Result<crate::model::Protection> {
    if mode.is_empty() {
        if !check_protection(p, password) {
            return Err(WRONG_PASSWORD.into());
        }
        return Ok(crate::model::Protection::default());
    }
    if !matches!(mode, "readOnly" | "comments" | "trackedChanges" | "forms") {
        return Err(format!("unknown protection: {mode}"));
    }
    if password.is_empty() {
        return Ok(crate::model::Protection { mode: mode.into(), ..Default::default() });
    }
    let (hash, salt) = protection_hash(password, None, SPIN);
    Ok(crate::model::Protection { mode: mode.into(), hash, salt, spin: SPIN, ..Default::default() })
}

/// Whether `password` lifts the protection (one without a password lifts with any; a hash in a form
/// this core does not make cannot be checked, so it lifts too, as protection is not encryption).
pub fn check_protection(p: &crate::model::Protection, password: &str) -> bool {
    if p.hash.is_empty() {
        return true;
    }
    let Ok(salt) = b64().decode(&p.salt) else { return true };
    let Ok(want) = b64().decode(&p.hash) else { return true };
    if want.len() != 64 {
        return true;
    }
    let spin = if p.spin == 0 { SPIN } else { p.spin };
    if spun_hash(&salt, password, spin, false) == want {
        return true;
    }
    // Files from other word processors hash the password's older 4-byte key, written as hex.
    let key = legacy_key(password);
    [format!("{key:08X}"), format!("{:08X}", key.swap_bytes())].iter().any(|hex| spun_hash(&salt, hex, spin, false) == want)
}

/// The older 4-byte password key of word processor files (the high word from a table of codes
/// per character position, the low word a rotating checksum).
fn legacy_key(password: &str) -> u32 {
    const INITIAL: [u16; 15] = [0xE1F0, 0x1D0F, 0xCC9C, 0x84C0, 0x110C, 0x0E10, 0xF1CE, 0x313E, 0x1872, 0xE139, 0xD40F, 0x84F9, 0x280C, 0xA96A, 0x4EC3];
    const MATRIX: [[u16; 7]; 15] = [
        [0xAEFC, 0x4DD9, 0x9BB2, 0x2745, 0x4E8A, 0x9D14, 0x2A09],
        [0x7B61, 0xF6C2, 0xFDA5, 0xEB6B, 0xC6F7, 0x9DCF, 0x2BBF],
        [0x4563, 0x8AC6, 0x05AD, 0x0B5A, 0x16B4, 0x2D68, 0x5AD0],
        [0x0375, 0x06EA, 0x0DD4, 0x1BA8, 0x3750, 0x6EA0, 0xDD40],
        [0xD849, 0xA0B3, 0x5147, 0xA28E, 0x553D, 0xAA7A, 0x44D5],
        [0x6F45, 0xDE8A, 0xAD35, 0x4A4B, 0x9496, 0x390D, 0x721A],
        [0xEB23, 0xC667, 0x9CEF, 0x29FF, 0x53FE, 0xA7FC, 0x5FD9],
        [0x47D3, 0x8FA6, 0x0F6D, 0x1EDA, 0x3DB4, 0x7B68, 0xF6D0],
        [0xB861, 0x60E3, 0xC1C6, 0x93AD, 0x377B, 0x6EF6, 0xDDEC],
        [0x45A0, 0x8B40, 0x06A1, 0x0D42, 0x1A84, 0x3508, 0x6A10],
        [0xAA51, 0x4483, 0x8906, 0x022D, 0x045A, 0x08B4, 0x1168],
        [0x76B4, 0xED68, 0xCAF1, 0x85C3, 0x1BA7, 0x374E, 0x6E9C],
        [0x3730, 0x6E60, 0xDCC0, 0xA9A1, 0x4363, 0x86C6, 0x1DAD],
        [0x3331, 0x6662, 0xCCC4, 0x89A9, 0x0373, 0x06E6, 0x0DCC],
        [0x1021, 0x2042, 0x4084, 0x8108, 0x1231, 0x2462, 0x48C4],
    ];
    let bytes: Vec<u8> = password.encode_utf16().take(15).map(|u| if u & 0xFF != 0 { (u & 0xFF) as u8 } else { (u >> 8) as u8 }).collect();
    if bytes.is_empty() {
        return 0;
    }
    let len = bytes.len();
    let mut high = INITIAL[len - 1];
    for (i, b) in bytes.iter().enumerate() {
        let row = &MATRIX[15 - len + i];
        for (bit, code) in row.iter().enumerate() {
            if b & (1 << bit) != 0 {
                high ^= code;
            }
        }
    }
    let mut low: u16 = 0;
    for b in bytes.iter().rev() {
        low = (((low >> 14) & 1) | ((low << 1) & 0x7FFF)) ^ u16::from(*b);
    }
    low = (((low >> 14) & 1) | ((low << 1) & 0x7FFF)) ^ (len as u16) ^ 0xCE4B;
    (u32::from(high) << 16) | u32::from(low)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_and_decrypts_a_package() {
        let package: Vec<u8> = (0..10_000u32).map(|i| (i * 7 % 251) as u8).collect();
        let file = encrypt(&package, "비밀 secret").unwrap();
        assert!(is_encrypted(&file));
        assert_eq!(decrypt(&file, "비밀 secret").unwrap(), package);
        assert_eq!(decrypt(&file, "wrong").unwrap_err(), WRONG_PASSWORD);
    }

    #[test]
    fn protection_checks_its_password() {
        let p = protect(&Default::default(), "readOnly", "pw").unwrap();
        assert_eq!(p.mode, "readOnly");
        assert!(check_protection(&p, "pw"));
        assert!(!check_protection(&p, "px"));
        assert!(protect(&p, "", "px").is_err());
        assert!(protect(&p, "", "pw").unwrap().is_off());
    }
}
