//! CMS EnvelopedData: a secret sealed for the holders of certificates (RSA, and elliptic
//! curves P-256 and P-384 by key agreement), and opened with a private key.

use super::der;
use super::x509::parse_cert;
use super::keys::{P256, P384};
use super::{oids, spki_key, Hash, Identity, PrivKey, PubKey, Rng};
use aes::cipher::{block_padding::Pkcs7, generic_array::GenericArray, BlockDecrypt, BlockDecryptMut, BlockEncrypt, BlockEncryptMut, KeyInit, KeyIvInit};
use rand_core::RngCore;
use rsa::Pkcs1v15Encrypt;

const ENVELOPED_DATA: &str = "1.2.840.113549.1.7.3";
const AES128_CBC: &str = "2.16.840.1.101.3.4.1.2";
const AES192_CBC: &str = "2.16.840.1.101.3.4.1.22";
const AES256_CBC: &str = "2.16.840.1.101.3.4.1.42";
const DES3_CBC: &str = "1.2.840.113549.3.7";
const RC2_CBC: &str = "1.2.840.113549.3.2";

/// Whether something can be sealed for this certificate (its key is of a kind known here).
pub fn can_seal(cert: &[u8]) -> bool {
    parse_cert(cert).ok().is_some_and(|c| spki_key(&c.spki).is_ok())
}

const AES128_WRAP: &str = "2.16.840.1.101.3.4.1.5";
const AES192_WRAP: &str = "2.16.840.1.101.3.4.1.25";
const AES256_WRAP: &str = "2.16.840.1.101.3.4.1.45";

/// Key agreement with a one-time key, and the hash its key is made with.
const AGREEMENTS: [(&str, Hash); 10] = [
    ("1.3.132.1.11.1", Hash::Sha256),
    ("1.3.132.1.11.2", Hash::Sha384),
    ("1.3.132.1.11.3", Hash::Sha512),
    ("1.3.132.1.11.0", Hash::Sha224),
    ("1.3.133.16.840.63.0.2", Hash::Sha1),
    // The same with the cofactor, which is 1 for these curves.
    ("1.3.132.1.14.1", Hash::Sha256),
    ("1.3.132.1.14.2", Hash::Sha384),
    ("1.3.132.1.14.3", Hash::Sha512),
    ("1.3.132.1.14.0", Hash::Sha224),
    ("1.3.133.16.840.63.0.3", Hash::Sha1),
];

/// One block of AES in the size of the key.
fn aes_block(key: &[u8], b: &mut [u8; 16], back: bool) {
    fn run<C: BlockEncrypt + BlockDecrypt + KeyInit>(key: &[u8], b: &mut [u8; 16], back: bool) {
        let Ok(c) = C::new_from_slice(key) else { return };
        let mut g = GenericArray::clone_from_slice(b);
        if back {
            c.decrypt_block(&mut g);
        } else {
            c.encrypt_block(&mut g);
        }
        b.copy_from_slice(&g);
    }
    match key.len() {
        16 => run::<aes::Aes128>(key, b, back),
        24 => run::<aes::Aes192>(key, b, back),
        _ => run::<aes::Aes256>(key, b, back),
    }
}

/// Key wrapping (RFC 3394).
fn wrap(by: &[u8], key: &[u8]) -> Vec<u8> {
    let (mut a, mut r) = ([0xa6u8; 8], key.to_vec());
    let n = r.len() / 8;
    for t in 0..6 * n {
        let i = t % n * 8;
        let mut b = [0u8; 16];
        b[..8].copy_from_slice(&a);
        b[8..].copy_from_slice(&r[i..i + 8]);
        aes_block(by, &mut b, false);
        a.copy_from_slice(&b[..8]);
        a.iter_mut().zip((t as u64 + 1).to_be_bytes()).for_each(|(x, y)| *x ^= y);
        r[i..i + 8].copy_from_slice(&b[8..]);
    }
    [a.to_vec(), r].concat()
}

fn unwrap(by: &[u8], sealed: &[u8]) -> Option<Vec<u8>> {
    if sealed.len() < 24 || sealed.len() > 1024 || sealed.len() % 8 != 0 {
        return None;
    }
    let (mut a, mut r) = ([0u8; 8], sealed[8..].to_vec());
    a.copy_from_slice(&sealed[..8]);
    let n = r.len() / 8;
    for t in (0..6 * n).rev() {
        let i = t % n * 8;
        a.iter_mut().zip((t as u64 + 1).to_be_bytes()).for_each(|(x, y)| *x ^= y);
        let mut b = [0u8; 16];
        b[..8].copy_from_slice(&a);
        b[8..].copy_from_slice(&r[i..i + 8]);
        aes_block(by, &mut b, true);
        a.copy_from_slice(&b[..8]);
        r[i..i + 8].copy_from_slice(&b[8..]);
    }
    (a == [0xa6; 8]).then_some(r)
}

/// The key that wraps the file's key, made of the shared secret (X9.63, RFC 5753).
fn wrapping_key(shared: &[u8], hash: Hash, alg: &[u8], ukm: Option<&[u8]>, size: usize) -> Vec<u8> {
    let user = ukm.map(|u| der::tlv(der::ctx(0), &der::octets(u))).unwrap_or_default();
    let info = der::seq(&[alg, &user, &der::tlv(der::ctx(2), &der::octets(&(size as u32 * 8).to_be_bytes()))]);
    let mut key = Vec::new();
    let mut n = 1u32;
    while key.len() < size {
        key.extend(hash.digest(&[shared, &n.to_be_bytes(), &info]));
        n += 1;
    }
    key.truncate(size);
    key
}

/// `key` sealed for the holder of an elliptic-curve key (a KeyAgreeRecipientInfo).
fn agree(key: &[u8], point: &[u8], curve: &str, rid: &[u8], rng: &mut Rng) -> Result<Vec<u8>, String> {
    let once = PrivKey::new_ec(curve, rng)?;
    let (scheme, hash) = AGREEMENTS[usize::from(curve == P384)];
    let alg = der::alg(AES256_WRAP, None);
    let sealed = wrap(&wrapping_key(&once.agree(point)?, hash, &alg, None, 32), key);
    let from = der::cons(der::ctx(1), &[&der::alg(oids::EC_PUBLIC_KEY, None), &der::bit_string(&once.public())]);
    Ok(der::cons(
        der::ctx(1),
        &[&der::small_int(3), &der::tlv(der::ctx(0), &from), &der::alg(scheme, Some(&alg)), &der::seq(&[&der::seq(&[rid, &der::octets(&sealed)])])],
    ))
}

/// The file's key out of a KeyAgreeRecipientInfo, when it is for `id`.
fn agreed(info: &der::Tlv, id: &Identity, mine: &super::x509::Cert) -> Result<Option<Vec<u8>>, String> {
    let mut k = info.reader();
    k.expect(der::INTEGER)?;
    let from = k.expect(der::ctx(0))?.reader().next()?;
    let ukm = k.optional(der::ctx(1))?.map(|u| u.reader().next().and_then(|o| o.octets())).transpose()?;
    let alg = k.expect(der::SEQUENCE)?;
    let mut keys = k.expect(der::SEQUENCE)?.reader();
    while !keys.is_empty() {
        let mut e = keys.next()?.reader();
        let rid = e.next()?;
        let mut x = rid.reader();
        let hit = if rid.tag == der::SEQUENCE { x.next()?.raw == mine.issuer.raw && x.next()?.raw == mine.serial.raw } else { x.next()?.octets()? == mine.subject_key_id() };
        if !hit {
            continue;
        }
        let sealed = e.next()?.octets()?;
        if from.tag != der::ctx(1) {
            return Err("the file's key is sealed in a way that is not known here".into());
        }
        let mut o = from.reader();
        o.expect(der::SEQUENCE)?;
        let shared = id.key.agree(o.expect(der::BIT_STRING)?.bits()?)?;
        let mut a = alg.reader();
        let scheme = a.expect(der::OID)?.oid()?;
        let hash = AGREEMENTS.iter().find(|x| x.0 == scheme).ok_or_else(|| format!("unsupported encryption {scheme}"))?.1;
        let way = a.expect(der::SEQUENCE)?;
        let size = match way.reader().expect(der::OID)?.oid()?.as_str() {
            AES128_WRAP => 16,
            AES192_WRAP => 24,
            AES256_WRAP => 32,
            o => return Err(format!("unsupported encryption {o}")),
        };
        return Ok(unwrap(&wrapping_key(&shared, hash, way.raw, ukm.as_deref(), size), &sealed));
    }
    Ok(None)
}

/// `content` for the holders of the keys of `certs` only.
pub fn seal(content: &[u8], certs: &[Vec<u8>], rng: &mut Rng) -> Result<Vec<u8>, String> {
    let mut key = [0u8; 32];
    rng.fill_bytes(&mut key);
    let mut iv = [0u8; 16];
    rng.fill_bytes(&mut iv);
    let body = cbc::Encryptor::<aes::Aes256>::new(&key.into(), &iv.into()).encrypt_padded_vec_mut::<Pkcs7>(content);
    let mut infos = Vec::new();
    let mut agreement = false;
    for c in certs {
        let cert = parse_cert(c)?;
        let rid = der::seq(&[cert.issuer.raw, cert.serial.raw]);
        let public = spki_key(&cert.spki)?;
        let k = match &public {
            PubKey::Rsa(k) => k,
            ec => {
                agreement = true;
                infos.push(agree(&key, &ec.bytes(), if matches!(ec, PubKey::P384(_)) { P384 } else { P256 }, &rid, rng)?);
                continue;
            }
        };
        let sealed = k.encrypt(rng, Pkcs1v15Encrypt, &key).map_err(|e| e.to_string())?;
        infos.push(der::seq(&[&der::small_int(0), &rid, &der::alg(oids::RSA, Some(&der::null())), &der::octets(&sealed)]));
    }
    let infos: Vec<&[u8]> = infos.iter().map(|v| v.as_slice()).collect();
    let env = der::seq(&[
        &der::small_int(if agreement { 2 } else { 0 }),
        &der::set_of(&infos),
        &der::seq(&[&der::oid(oids::DATA), &der::alg(AES256_CBC, Some(&der::octets(&iv))), &der::tlv(0x80, &body)]),
    ]);
    Ok(der::seq(&[&der::oid(ENVELOPED_DATA), &der::tlv(der::ctx(0), &env)]))
}

/// The secret, when the key of `id` opens one of the envelopes' locks.
pub fn unseal(cms: &[u8], id: &Identity) -> Result<Vec<u8>, String> {
    let mine = parse_cert(&id.cert)?;
    let mut r = der::parse_one(cms)?.expect(der::SEQUENCE)?.reader();
    if r.expect(der::OID)?.oid()? != ENVELOPED_DATA {
        return Err("not an envelope".into());
    }
    let mut e = r.expect(der::ctx(0))?.reader().expect(der::SEQUENCE)?.reader();
    e.expect(der::INTEGER)?;
    e.optional(der::ctx(0))?;
    let mut infos = e.next()?.reader();
    let mut key: Option<Vec<u8>> = None;
    while !infos.is_empty() && key.is_none() {
        let i = infos.next()?;
        if i.tag == der::ctx(1) {
            key = agreed(&i, id, &mine)?;
            continue;
        }
        if i.tag != der::SEQUENCE {
            continue;
        }
        let mut k = i.reader();
        k.expect(der::INTEGER)?;
        let rid = k.next()?;
        let hit = if rid.tag == der::SEQUENCE {
            let mut x = rid.reader();
            x.next()?.raw == mine.issuer.raw && x.next()?.raw == mine.serial.raw
        } else {
            rid.content == mine.subject_key_id()
        };
        k.expect(der::SEQUENCE)?;
        let sealed = k.next()?.octets()?;
        if let (true, PrivKey::Rsa(k)) = (hit, &id.key) {
            key = k.decrypt(Pkcs1v15Encrypt, &sealed).ok();
        }
    }
    let key = key.ok_or("another certificate opens this file")?;
    let mut c = e.expect(der::SEQUENCE)?.reader();
    c.expect(der::OID)?;
    let mut alg = c.expect(der::SEQUENCE)?.reader();
    let what = alg.expect(der::OID)?.oid()?;
    let params = if alg.is_empty() { None } else { Some(alg.next()?) };
    let body = {
        let b = c.next()?;
        if b.constructed() {
            // Pieces of an indefinite-length string.
            let mut all = Vec::new();
            let mut r = b.reader();
            while !r.is_empty() {
                all.extend(r.next()?.octets()?);
            }
            all
        } else {
            b.content.to_vec()
        }
    };
    let iv = match &params {
        Some(p) if p.tag == der::SEQUENCE => {
            let mut x = p.reader();
            let mut iv = Vec::new();
            while !x.is_empty() {
                let t = x.next()?;
                if t.tag == der::OCTET_STRING {
                    iv = t.octets()?;
                }
            }
            iv
        }
        Some(p) => p.octets()?,
        None => Vec::new(),
    };
    let bad = |_| "the file's key cannot be read".to_string();
    macro_rules! open {
        ($c:ty) => {
            cbc::Decryptor::<$c>::new_from_slices(&key, &iv).map_err(|e| e.to_string())?.decrypt_padded_vec_mut::<Pkcs7>(&body).map_err(bad)
        };
    }
    match what.as_str() {
        AES128_CBC => open!(aes::Aes128),
        AES192_CBC => open!(aes::Aes192),
        AES256_CBC => open!(aes::Aes256),
        DES3_CBC => open!(des::TdesEde3),
        RC2_CBC => open!(rc2::Rc2),
        o => Err(format!("unsupported encryption {o}")),
    }
}
