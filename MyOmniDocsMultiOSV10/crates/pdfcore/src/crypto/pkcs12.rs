//! PKCS#12 (PFX) identity files: reading the common encryption schemes and
//! writing PBES2 / AES-256 files with a SHA-256 MAC.

use super::der::{self, Tlv};
use super::x509::parse_cert;
use super::{oids, sha1, spki_key, Hash, Identity, PrivKey, Rng};
use cbc::cipher::block_padding::Pkcs7;
use cbc::cipher::{BlockCipher, BlockDecryptMut, BlockEncryptMut, InnerIvInit, KeyInit, KeyIvInit};
use hmac::{Hmac, Mac};
use rand_core::RngCore;
use rsa::traits::{PrivateKeyParts, PublicKeyParts};
use rsa::{BigUint, RsaPrivateKey};
use sha1::Sha1;
use sha2::{Sha224, Sha256, Sha384, Sha512};

const PBES2: &str = "1.2.840.113549.1.5.13";
const PBKDF2: &str = "1.2.840.113549.1.5.12";
const HMAC_SHA1: &str = "1.2.840.113549.2.7";
const HMAC_SHA224: &str = "1.2.840.113549.2.8";
const HMAC_SHA256: &str = "1.2.840.113549.2.9";
const HMAC_SHA384: &str = "1.2.840.113549.2.10";
const HMAC_SHA512: &str = "1.2.840.113549.2.11";
const AES128_CBC: &str = "2.16.840.1.101.3.4.1.2";
const AES192_CBC: &str = "2.16.840.1.101.3.4.1.22";
const AES256_CBC: &str = "2.16.840.1.101.3.4.1.42";
const DES_EDE3_CBC: &str = "1.2.840.113549.3.7";
const DES_CBC: &str = "1.3.14.3.2.7";
const PBE_SHA_RC2_128: &str = "1.2.840.113549.1.12.1.5";
const PBE_SHA_RC2_40: &str = "1.2.840.113549.1.12.1.6";
const PBE_SHA_3DES: &str = "1.2.840.113549.1.12.1.3";
const PBE_SHA_2DES: &str = "1.2.840.113549.1.12.1.4";

const BAG_KEY: &str = "1.2.840.113549.1.12.10.1.1";
const BAG_SHROUDED_KEY: &str = "1.2.840.113549.1.12.10.1.2";
const BAG_CERT: &str = "1.2.840.113549.1.12.10.1.3";
const BAG_SAFE_CONTENTS: &str = "1.2.840.113549.1.12.10.1.6";
const CERT_X509: &str = "1.2.840.113549.1.9.22.1";
const ATTR_FRIENDLY_NAME: &str = "1.2.840.113549.1.9.20";
const ATTR_LOCAL_KEY_ID: &str = "1.2.840.113549.1.9.21";

const KDF_ITERATIONS: u64 = 10_000;
const MAC_ITERATIONS: u64 = 2048;

const PASSWORD: &str = "password";

// ---------------------------------------------------------------- primitives

/// BMPString form of a password with the two-byte terminator (PKCS#12 key derivation input).
fn bmp_password(pw: &str) -> Vec<u8> {
    let mut v: Vec<u8> = pw.encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
    v.extend_from_slice(&[0, 0]);
    v
}

fn block_size(h: Hash) -> usize {
    match h {
        Hash::Sha384 | Hash::Sha512 => 128,
        _ => 64,
    }
}

/// PKCS#12 key derivation (RFC 7292 appendix B.2). `id`: 1 key, 2 IV, 3 MAC key.
fn p12_kdf(h: Hash, pw: &[u8], salt: &[u8], id: u8, iterations: u64, n: usize) -> Vec<u8> {
    let v = block_size(h);
    let fill = |src: &[u8]| -> Vec<u8> {
        if src.is_empty() {
            return Vec::new();
        }
        let len = v * src.len().div_ceil(v);
        (0..len).map(|i| src[i % src.len()]).collect()
    };
    let d = vec![id; v];
    let mut i_buf = fill(salt);
    i_buf.extend(fill(pw));
    let mut out = Vec::with_capacity(n);
    loop {
        let mut a = h.digest(&[&d, &i_buf]);
        for _ in 1..iterations.max(1) {
            a = h.digest(&[&a]);
        }
        let take = (n - out.len()).min(a.len());
        out.extend_from_slice(&a[..take]);
        if out.len() >= n {
            return out;
        }
        let b: Vec<u8> = (0..v).map(|i| a[i % a.len()]).collect();
        for block in i_buf.chunks_mut(v) {
            // block = (block + b + 1) mod 2^(8v)
            let mut carry: u16 = 1;
            for k in (0..v).rev() {
                let s = block[k] as u16 + b[k] as u16 + carry;
                block[k] = s as u8;
                carry = s >> 8;
            }
        }
    }
}

fn hmac_with(h: Hash, key: &[u8], data: &[u8]) -> Vec<u8> {
    fn run<M: Mac + KeyInit>(key: &[u8], data: &[u8]) -> Vec<u8> {
        let mut m = <M as Mac>::new_from_slice(key).expect("HMAC takes any key length");
        m.update(data);
        m.finalize().into_bytes().to_vec()
    }
    match h {
        Hash::Sha1 => run::<Hmac<Sha1>>(key, data),
        Hash::Sha224 => run::<Hmac<Sha224>>(key, data),
        Hash::Sha256 => run::<Hmac<Sha256>>(key, data),
        Hash::Sha384 => run::<Hmac<Sha384>>(key, data),
        Hash::Sha512 => run::<Hmac<Sha512>>(key, data),
    }
}

fn pbkdf2_with(h: Hash, pw: &[u8], salt: &[u8], iterations: u32, n: usize) -> Vec<u8> {
    let mut out = vec![0u8; n];
    match h {
        Hash::Sha1 => pbkdf2::pbkdf2_hmac::<Sha1>(pw, salt, iterations, &mut out),
        Hash::Sha224 => pbkdf2::pbkdf2_hmac::<Sha224>(pw, salt, iterations, &mut out),
        Hash::Sha256 => pbkdf2::pbkdf2_hmac::<Sha256>(pw, salt, iterations, &mut out),
        Hash::Sha384 => pbkdf2::pbkdf2_hmac::<Sha384>(pw, salt, iterations, &mut out),
        Hash::Sha512 => pbkdf2::pbkdf2_hmac::<Sha512>(pw, salt, iterations, &mut out),
    }
    out
}

fn cbc_decrypt<C: BlockCipher + BlockDecryptMut>(c: C, iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let dec = cbc::Decryptor::<C>::inner_iv_slice_init(c, iv).map_err(|_| "bad IV".to_string())?;
    dec.decrypt_padded_vec_mut::<Pkcs7>(data).map_err(|_| PASSWORD.to_string())
}

fn new_cipher<C: KeyInit>(key: &[u8]) -> Result<C, String> {
    C::new_from_slice(key).map_err(|_| "bad key length".to_string())
}

/// Block cipher in CBC mode by algorithm OID (PBES2 encryption schemes).
fn decrypt_scheme(oid: &str, key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    match oid {
        AES128_CBC | AES192_CBC | AES256_CBC => match key.len() {
            16 => cbc_decrypt(new_cipher::<aes::Aes128>(key)?, iv, data),
            24 => cbc_decrypt(new_cipher::<aes::Aes192>(key)?, iv, data),
            32 => cbc_decrypt(new_cipher::<aes::Aes256>(key)?, iv, data),
            _ => Err("bad key length".into()),
        },
        DES_EDE3_CBC => cbc_decrypt(new_cipher::<des::TdesEde3>(key)?, iv, data),
        DES_CBC => cbc_decrypt(new_cipher::<des::Des>(key)?, iv, data),
        _ => Err(format!("unsupported encryption {oid}")),
    }
}

fn scheme_key_len(oid: &str) -> Option<usize> {
    Some(match oid {
        AES128_CBC => 16,
        AES192_CBC => 24,
        AES256_CBC => 32,
        DES_EDE3_CBC => 24,
        DES_CBC => 8,
        _ => return None,
    })
}

fn prf_hash(oid: &str) -> Option<Hash> {
    Some(match oid {
        HMAC_SHA1 => Hash::Sha1,
        HMAC_SHA224 => Hash::Sha224,
        HMAC_SHA256 => Hash::Sha256,
        HMAC_SHA384 => Hash::Sha384,
        HMAC_SHA512 => Hash::Sha512,
        _ => return None,
    })
}

fn prf_oid(h: Hash) -> &'static str {
    match h {
        Hash::Sha1 => HMAC_SHA1,
        Hash::Sha224 => HMAC_SHA224,
        Hash::Sha256 => HMAC_SHA256,
        Hash::Sha384 => HMAC_SHA384,
        Hash::Sha512 => HMAC_SHA512,
    }
}

fn hash_oid(h: Hash) -> &'static str {
    match h {
        Hash::Sha1 => oids::SHA1,
        Hash::Sha224 => oids::SHA224,
        Hash::Sha256 => oids::SHA256,
        Hash::Sha384 => oids::SHA384,
        Hash::Sha512 => oids::SHA512,
    }
}

/// Decrypts data protected with a password-based encryption AlgorithmIdentifier.
fn pbe_decrypt(alg: &Tlv, password: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let mut r = alg.reader();
    let oid = r.expect(der::OID)?.oid()?;
    let params = r.next()?;
    if oid == PBES2 {
        let mut p = params.reader();
        let kdf = p.expect(der::SEQUENCE)?;
        let enc = p.expect(der::SEQUENCE)?;
        let mut kr = kdf.reader();
        if kr.expect(der::OID)?.oid()? != PBKDF2 {
            return Err("unsupported key derivation".into());
        }
        let kp = kr.expect(der::SEQUENCE)?;
        let mut kpr = kp.reader();
        let salt = kpr.expect(der::OCTET_STRING)?.content;
        let iterations = kpr.expect(der::INTEGER)?.small_uint()?;
        let mut key_len = None;
        let mut prf = Hash::Sha1;
        while !kpr.is_empty() {
            let f = kpr.next()?;
            match f.tag {
                der::INTEGER => key_len = Some(f.small_uint()? as usize),
                der::SEQUENCE => {
                    let o = f.reader().expect(der::OID)?.oid()?;
                    prf = prf_hash(&o).ok_or_else(|| format!("unsupported PRF {o}"))?;
                }
                _ => {}
            }
        }
        let mut er = enc.reader();
        let enc_oid = er.expect(der::OID)?.oid()?;
        let iv = er.expect(der::OCTET_STRING)?.content;
        let n = key_len.or_else(|| scheme_key_len(&enc_oid)).ok_or_else(|| format!("unsupported encryption {enc_oid}"))?;
        if iterations > 10_000_000 || n > 64 {
            return Err("unreasonable key derivation parameters".into());
        }
        let key = pbkdf2_with(prf, password.as_bytes(), salt, iterations as u32, n);
        return decrypt_scheme(&enc_oid, &key, iv, data);
    }
    // PKCS#12 legacy schemes: SHA-1 key derivation, BMPString password.
    let mut p = params.reader();
    let salt = p.expect(der::OCTET_STRING)?.content;
    let iterations = p.optional(der::INTEGER)?.map(|t| t.small_uint()).transpose()?.unwrap_or(1);
    if iterations > 10_000_000 {
        return Err("unreasonable key derivation parameters".into());
    }
    let pw = bmp_password(password);
    let derive = |id: u8, n: usize| p12_kdf(Hash::Sha1, &pw, salt, id, iterations, n);
    match oid.as_str() {
        PBE_SHA_3DES => cbc_decrypt(new_cipher::<des::TdesEde3>(&derive(1, 24))?, &derive(2, 8), data),
        PBE_SHA_2DES => cbc_decrypt(new_cipher::<des::TdesEde2>(&derive(1, 16))?, &derive(2, 8), data),
        PBE_SHA_RC2_40 => cbc_decrypt(rc2::Rc2::new_with_eff_key_len(&derive(1, 5), 40), &derive(2, 8), data),
        PBE_SHA_RC2_128 => cbc_decrypt(rc2::Rc2::new_with_eff_key_len(&derive(1, 16), 128), &derive(2, 8), data),
        o => Err(format!("unsupported encryption {o}")),
    }
}

// ---------------------------------------------------------------- reading

#[derive(Default)]
struct Bags {
    /// (localKeyId, PKCS#8 PrivateKeyInfo DER)
    keys: Vec<(Option<Vec<u8>>, Vec<u8>)>,
    /// (localKeyId, certificate DER)
    certs: Vec<(Option<Vec<u8>>, Vec<u8>)>,
}

fn local_key_id(attrs: Option<Tlv>) -> Option<Vec<u8>> {
    let mut r = attrs?.reader();
    while !r.is_empty() {
        let a = r.next().ok()?;
        let mut ar = a.reader();
        if ar.next().ok()?.oid().ok()? == ATTR_LOCAL_KEY_ID {
            let set = ar.next().ok()?;
            return set.reader().next().ok()?.octets().ok();
        }
    }
    None
}

fn read_safe_contents(data: &[u8], password: &str, out: &mut Bags, depth: usize) -> Result<(), String> {
    if depth > 8 {
        return Err("PKCS#12: nesting too deep".into());
    }
    let seq = der::parse_one(data)?.expect(der::SEQUENCE)?;
    let mut r = seq.reader();
    while !r.is_empty() {
        let bag = r.expect(der::SEQUENCE)?;
        let mut br = bag.reader();
        let bag_id = br.expect(der::OID)?.oid()?;
        let value = br.expect(der::ctx(0))?.reader().next()?;
        let lkid = local_key_id(br.optional(der::SET)?);
        match bag_id.as_str() {
            BAG_KEY => out.keys.push((lkid, value.raw.to_vec())),
            BAG_SHROUDED_KEY => {
                let mut vr = value.reader();
                let alg = vr.expect(der::SEQUENCE)?;
                let enc = vr.expect(der::OCTET_STRING)?.octets()?;
                out.keys.push((lkid, pbe_decrypt(&alg, password, &enc)?));
            }
            BAG_CERT => {
                let mut vr = value.reader();
                if vr.expect(der::OID)?.oid()? == CERT_X509 {
                    let c = vr.expect(der::ctx(0))?.reader().next()?.octets()?;
                    out.certs.push((lkid, c));
                }
            }
            BAG_SAFE_CONTENTS => read_safe_contents(value.raw, password, out, depth + 1)?,
            _ => {}
        }
    }
    Ok(())
}

/// Private key from PKCS#8 PrivateKeyInfo.
fn parse_pkcs8(der_bytes: &[u8]) -> Result<PrivKey, String> {
    let pki = der::parse_one(der_bytes).map_err(|_| PASSWORD.to_string())?;
    let mut r = pki.reader();
    r.expect(der::INTEGER)?;
    let alg = r.expect(der::SEQUENCE)?;
    let mut ar = alg.reader();
    let oid = ar.expect(der::OID)?.oid()?;
    if oid == oids::EC_PUBLIC_KEY {
        let curve = ar.next()?.oid().map_err(|_| "unsupported key")?;
        let pk = r.expect(der::OCTET_STRING)?.octets()?;
        let mut k = der::parse_one(&pk)?.expect(der::SEQUENCE)?.reader();
        k.expect(der::INTEGER)?;
        return PrivKey::ec(&curve, &k.expect(der::OCTET_STRING)?.octets()?);
    }
    if oid != oids::RSA && oid != oids::RSA_PSS {
        return Err("unsupported key".into());
    }
    let pk = r.expect(der::OCTET_STRING)?.octets()?;
    let seq = der::parse_one(&pk)?.expect(der::SEQUENCE)?;
    let mut kr = seq.reader();
    kr.expect(der::INTEGER)?;
    let mut ints = Vec::new();
    for _ in 0..5 {
        ints.push(BigUint::from_bytes_be(kr.expect(der::INTEGER)?.uint_bytes()?));
    }
    let q = ints.pop().unwrap_or_default();
    let p = ints.pop().unwrap_or_default();
    let d = ints.pop().unwrap_or_default();
    let e = ints.pop().unwrap_or_default();
    let n = ints.pop().unwrap_or_default();
    let mut key = RsaPrivateKey::from_components(n, e, d, vec![p, q]).map_err(|e| format!("RSA key: {e}"))?;
    key.validate().map_err(|e| format!("RSA key: {e}"))?;
    key.precompute().map_err(|e| format!("RSA key: {e}"))?;
    Ok(PrivKey::Rsa(Box::new(key)))
}

pub fn p12_read(data: &[u8], password: &str) -> Result<Identity, String> {
    let pfx = der::parse_one(data)?.expect(der::SEQUENCE)?;
    let mut r = pfx.reader();
    if r.expect(der::INTEGER)?.small_uint()? != 3 {
        return Err("PKCS#12: unsupported version".into());
    }
    let auth_safe = r.expect(der::SEQUENCE)?;
    let mut ar = auth_safe.reader();
    if ar.expect(der::OID)?.oid()? != oids::DATA {
        return Err("PKCS#12: public-key integrity mode is not supported".into());
    }
    let content = ar.expect(der::ctx(0))?.reader().next()?.octets()?;

    if let Some(mac_data) = r.optional(der::SEQUENCE)? {
        let mut mr = mac_data.reader();
        let digest_info = mr.expect(der::SEQUENCE)?;
        let salt = mr.expect(der::OCTET_STRING)?.content;
        let iterations = mr.optional(der::INTEGER)?.map(|t| t.small_uint()).transpose()?.unwrap_or(1);
        let mut dr = digest_info.reader();
        let alg = dr.expect(der::SEQUENCE)?;
        let expected = dr.expect(der::OCTET_STRING)?.content;
        let alg_oid = alg.reader().expect(der::OID)?.oid()?;
        let h = Hash::from_oid(&alg_oid).ok_or_else(|| format!("PKCS#12: unsupported MAC {alg_oid}"))?;
        if iterations > 10_000_000 {
            return Err("unreasonable key derivation parameters".into());
        }
        let n = h.digest(&[]).len();
        // An empty password is written with or without the terminator, depending on the toolkit.
        let mut candidates = vec![bmp_password(password)];
        if password.is_empty() {
            candidates.push(Vec::new());
        }
        let ok = candidates.iter().any(|pw| {
            let key = p12_kdf(h, pw, salt, 3, iterations, n);
            hmac_with(h, &key, &content) == expected
        });
        if !ok {
            return Err(PASSWORD.into());
        }
    }

    let mut bags = Bags::default();
    let list = der::parse_one(&content)?.expect(der::SEQUENCE)?;
    let mut lr = list.reader();
    while !lr.is_empty() {
        let ci = lr.expect(der::SEQUENCE)?;
        let mut cr = ci.reader();
        let ty = cr.expect(der::OID)?.oid()?;
        let body = cr.expect(der::ctx(0))?.reader().next()?;
        match ty.as_str() {
            oids::DATA => read_safe_contents(&body.octets()?, password, &mut bags, 0)?,
            oids::ENCRYPTED_DATA => {
                let mut er = body.reader();
                er.expect(der::INTEGER)?;
                let eci = er.expect(der::SEQUENCE)?;
                let mut eir = eci.reader();
                eir.expect(der::OID)?;
                let alg = eir.expect(der::SEQUENCE)?;
                let Some(enc) = eir.next().ok().filter(|t| t.tag & 0xDF == 0x80) else { continue };
                let plain = pbe_decrypt(&alg, password, &enc.octets()?)?;
                read_safe_contents(&plain, password, &mut bags, 0).map_err(|_| PASSWORD.to_string())?;
            }
            _ => return Err("PKCS#12: public-key encrypted contents are not supported".into()),
        }
    }

    let mut unsupported = false;
    let mut found: Option<(Option<Vec<u8>>, PrivKey)> = None;
    for (lkid, k) in &bags.keys {
        match parse_pkcs8(k) {
            Ok(key) => {
                found = Some((lkid.clone(), key));
                break;
            }
            Err(e) if e == "unsupported key" => unsupported = true,
            Err(e) => return Err(e),
        }
    }
    let Some((lkid, key)) = found else {
        return Err(if unsupported { "unsupported key".into() } else { "no private key".into() });
    };
    let public = key.public();
    let matches_key = |c: &[u8]| -> bool { parse_cert(c).ok().and_then(|pc| spki_key(&pc.spki).ok()).is_some_and(|k| k.bytes() == public) };
    let idx = bags
        .certs
        .iter()
        .position(|(id, c)| lkid.is_some() && *id == lkid && matches_key(c))
        .or_else(|| bags.certs.iter().position(|(_, c)| matches_key(c)))
        .ok_or("no certificate for the private key")?;
    let cert = bags.certs[idx].1.clone();
    let chain = bags.certs.iter().enumerate().filter(|(i, _)| *i != idx).map(|(_, c)| c.1.clone()).collect();
    Ok(Identity { cert, chain, key })
}

// ---------------------------------------------------------------- writing

/// PKCS#8 PrivateKeyInfo of an RSA key.
pub(super) fn pkcs8(key: &RsaPrivateKey) -> Vec<u8> {
    let mut k = key.clone();
    let _ = k.precompute();
    let primes = k.primes();
    let (p, q) = (&primes[0], &primes[1]);
    let one = BigUint::from(1u8);
    let dp = k.dp().cloned().unwrap_or_else(|| k.d() % (p - &one));
    let dq = k.dq().cloned().unwrap_or_else(|| k.d() % (q - &one));
    let qinv = k.crt_coefficient().unwrap_or_default();
    let u = |b: &BigUint| der::uint(&b.to_bytes_be());
    let rsa_key = der::seq(&[
        &der::small_int(0),
        &u(k.n()),
        &u(k.e()),
        &u(k.d()),
        &u(p),
        &u(q),
        &u(&dp),
        &u(&dq),
        &u(&qinv),
    ]);
    der::seq(&[&der::small_int(0), &der::alg(oids::RSA, Some(&der::null())), &der::octets(&rsa_key)])
}

/// PBES2 encryption with PBKDF2 and AES-CBC. Returns (AlgorithmIdentifier, ciphertext).
fn pbes2_encrypt(plain: &[u8], password: &str, prf: Hash, aes_bits: usize, rng: &mut Rng) -> (Vec<u8>, Vec<u8>) {
    let mut salt = [0u8; 16];
    let mut iv = [0u8; 16];
    rng.fill_bytes(&mut salt);
    rng.fill_bytes(&mut iv);
    let n = aes_bits / 8;
    let key = pbkdf2_with(prf, password.as_bytes(), &salt, KDF_ITERATIONS as u32, n);
    fn enc<C: BlockCipher + BlockEncryptMut + KeyInit>(key: &[u8], iv: &[u8], plain: &[u8]) -> Vec<u8> {
        cbc::Encryptor::<C>::new_from_slices(key, iv).expect("key and IV sizes").encrypt_padded_vec_mut::<Pkcs7>(plain)
    }
    let (enc_oid, ct) = match aes_bits {
        128 => (AES128_CBC, enc::<aes::Aes128>(&key, &iv, plain)),
        192 => (AES192_CBC, enc::<aes::Aes192>(&key, &iv, plain)),
        _ => (AES256_CBC, enc::<aes::Aes256>(&key, &iv, plain)),
    };
    let kdf_params = if prf == Hash::Sha1 {
        der::seq(&[&der::octets(&salt), &der::small_int(KDF_ITERATIONS)])
    } else {
        der::seq(&[&der::octets(&salt), &der::small_int(KDF_ITERATIONS), &der::alg(prf_oid(prf), Some(&der::null()))])
    };
    let params = der::seq(&[&der::alg(PBKDF2, Some(&kdf_params)), &der::alg(enc_oid, Some(&der::octets(&iv)))]);
    (der::alg(PBES2, Some(&params)), ct)
}

fn attributes(friendly_name: &str, lkid: &[u8]) -> Vec<u8> {
    let mut attrs = vec![der::seq(&[&der::oid(ATTR_LOCAL_KEY_ID), &der::set_of(&[&der::octets(lkid)])])];
    if !friendly_name.is_empty() {
        attrs.push(der::seq(&[&der::oid(ATTR_FRIENDLY_NAME), &der::set_of(&[&der::bmp(friendly_name)])]));
    }
    der::set_of(&attrs.iter().map(|v| v.as_slice()).collect::<Vec<_>>())
}

fn safe_bag(bag_id: &str, value: &[u8], attrs: Option<&[u8]>) -> Vec<u8> {
    let v = der::tlv(der::ctx(0), value);
    match attrs {
        Some(a) => der::seq(&[&der::oid(bag_id), &v, a]),
        None => der::seq(&[&der::oid(bag_id), &v]),
    }
}

fn data_content_info(content: &[u8]) -> Vec<u8> {
    der::seq(&[&der::oid(oids::DATA), &der::tlv(der::ctx(0), &der::octets(content))])
}

pub fn p12_write(id: &Identity, password: &str, friendly_name: &str, rng: &mut Rng) -> Vec<u8> {
    p12_write_with(id, password, friendly_name, rng, Hash::Sha256, 256)
}

pub(crate) fn p12_write_with(
    id: &Identity,
    password: &str,
    friendly_name: &str,
    rng: &mut Rng,
    prf: Hash,
    aes_bits: usize,
) -> Vec<u8> {
    let lkid = sha1(&id.cert);
    let attrs = attributes(friendly_name, &lkid);

    // Certificates: encrypted SafeContents.
    let cert_bag = |c: &[u8]| der::seq(&[&der::oid(CERT_X509), &der::tlv(der::ctx(0), &der::octets(c))]);
    let mut cert_bags = vec![safe_bag(BAG_CERT, &cert_bag(&id.cert), Some(&attrs))];
    for c in &id.chain {
        cert_bags.push(safe_bag(BAG_CERT, &cert_bag(c), None));
    }
    let certs_sc = der::seq(&cert_bags.iter().map(|v| v.as_slice()).collect::<Vec<_>>());
    let (alg, ct) = pbes2_encrypt(&certs_sc, password, prf, aes_bits, rng);
    let eci = der::seq(&[&der::oid(oids::DATA), &alg, &der::tlv(der::ctx_prim(0), &ct)]);
    let encrypted_data = der::seq(&[&der::small_int(0), &eci]);
    let certs_ci = der::seq(&[&der::oid(oids::ENCRYPTED_DATA), &der::tlv(der::ctx(0), &encrypted_data)]);

    // Key: shrouded key bag in plain SafeContents.
    let (kalg, kct) = pbes2_encrypt(&id.key.pkcs8(), password, prf, aes_bits, rng);
    let epki = der::seq(&[&kalg, &der::octets(&kct)]);
    let key_sc = der::seq(&[&safe_bag(BAG_SHROUDED_KEY, &epki, Some(&attrs))]);
    let key_ci = data_content_info(&key_sc);

    let auth_safe = der::seq(&[&certs_ci, &key_ci]);

    // MAC: HMAC-SHA-256 with the PKCS#12 key derivation.
    let mut salt = [0u8; 16];
    rng.fill_bytes(&mut salt);
    let mac_key = p12_kdf(Hash::Sha256, &bmp_password(password), &salt, 3, MAC_ITERATIONS, 32);
    let mac = hmac_with(Hash::Sha256, &mac_key, &auth_safe);
    let mac_data = der::seq(&[
        &der::seq(&[&der::alg(hash_oid(Hash::Sha256), Some(&der::null())), &der::octets(&mac)]),
        &der::octets(&salt),
        &der::small_int(MAC_ITERATIONS),
    ]);

    der::seq(&[&der::small_int(3), &data_content_info(&auth_safe), &mac_data])
}
