//! CMS EnvelopedData: a secret sealed for the holders of certificates (RSA), and opened with a private key.

use super::der;
use super::x509::parse_cert;
use super::{oids, spki_key, Identity, PubKey, Rng};
use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use rand_core::RngCore;
use rsa::Pkcs1v15Encrypt;

const ENVELOPED_DATA: &str = "1.2.840.113549.1.7.3";
const AES128_CBC: &str = "2.16.840.1.101.3.4.1.2";
const AES192_CBC: &str = "2.16.840.1.101.3.4.1.22";
const AES256_CBC: &str = "2.16.840.1.101.3.4.1.42";
const DES3_CBC: &str = "1.2.840.113549.3.7";
const RC2_CBC: &str = "1.2.840.113549.3.2";

/// Whether something can be sealed for this certificate (it has an RSA key).
pub fn can_seal(cert: &[u8]) -> bool {
    parse_cert(cert).ok().and_then(|c| spki_key(&c.spki).ok()).is_some_and(|k| matches!(k, PubKey::Rsa(_)))
}

/// `content` for the holders of the keys of `certs` only.
pub fn seal(content: &[u8], certs: &[Vec<u8>], rng: &mut Rng) -> Result<Vec<u8>, String> {
    let mut key = [0u8; 32];
    rng.fill_bytes(&mut key);
    let mut iv = [0u8; 16];
    rng.fill_bytes(&mut iv);
    let body = cbc::Encryptor::<aes::Aes256>::new(&key.into(), &iv.into()).encrypt_padded_vec_mut::<Pkcs7>(content);
    let mut infos = Vec::new();
    for c in certs {
        let cert = parse_cert(c)?;
        let PubKey::Rsa(k) = spki_key(&cert.spki)? else { return Err("the certificate's key cannot be used to protect a file".into()) };
        let sealed = k.encrypt(rng, Pkcs1v15Encrypt, &key).map_err(|e| e.to_string())?;
        infos.push(der::seq(&[&der::small_int(0), &der::seq(&[cert.issuer.raw, cert.serial.raw]), &der::alg(oids::RSA, Some(&der::null())), &der::octets(&sealed)]));
    }
    let infos: Vec<&[u8]> = infos.iter().map(|v| v.as_slice()).collect();
    let env = der::seq(&[
        &der::small_int(0),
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
    let mut key = None;
    while !infos.is_empty() && key.is_none() {
        let i = infos.next()?;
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
        if hit {
            key = id.key.decrypt(Pkcs1v15Encrypt, &sealed).ok();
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
