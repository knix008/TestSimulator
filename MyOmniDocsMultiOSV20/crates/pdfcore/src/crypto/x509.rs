//! X.509 certificates: self-signed creation, field extraction, signature checks.

use super::der::{self, Tlv};
use super::revocation::{source_extensions, Sources, EKU_OCSP};
use super::{hex, oids, sha1, spki_bits, Hash, Identity, Rng};
use rand_core::RngCore;
use rsa::traits::PublicKeyParts;
use rsa::RsaPrivateKey;
use serde::Serialize;

/// Readable summary of a certificate.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CertInfo {
    /// Subject common name.
    pub subject: String,
    pub organization: String,
    pub email: String,
    /// Issuer common name.
    pub issuer: String,
    pub issuer_org: String,
    /// Serial number, upper-case hex.
    pub serial: String,
    /// ISO 8601 UTC.
    pub not_before: String,
    pub not_after: String,
    pub self_signed: bool,
    pub key_bits: usize,
}

const EXT_BASIC_CONSTRAINTS: &str = "2.5.29.19";
const EXT_KEY_USAGE: &str = "2.5.29.15";
const EXT_EXT_KEY_USAGE: &str = "2.5.29.37";
const EXT_SUBJECT_KEY_ID: &str = "2.5.29.14";
const EXT_SUBJECT_ALT_NAME: &str = "2.5.29.17";
/// Extended key usage: document signing.
const EKU_DOCUMENT_SIGNING: &str = "1.3.6.1.4.1.311.10.3.12";
const EKU_EMAIL_PROTECTION: &str = "1.3.6.1.5.5.7.3.4";

/// The parts of a certificate the other modules need.
pub(crate) struct Cert<'a> {
    pub tbs: Tlv<'a>,
    pub sig_alg: Tlv<'a>,
    pub signature: &'a [u8],
    /// INTEGER element of the serial number.
    pub serial: Tlv<'a>,
    pub issuer: Tlv<'a>,
    pub subject: Tlv<'a>,
    pub not_before: Tlv<'a>,
    pub not_after: Tlv<'a>,
    pub spki: Tlv<'a>,
    /// Extensions: (OID, critical, extnValue content).
    pub extensions: Vec<(String, bool, &'a [u8])>,
}

pub(crate) fn parse_cert(der_bytes: &[u8]) -> Result<Cert<'_>, String> {
    let cert = der::parse_one(der_bytes)?.expect(der::SEQUENCE)?;
    let mut r = cert.reader();
    let tbs = r.expect(der::SEQUENCE)?;
    let sig_alg = r.expect(der::SEQUENCE)?;
    let signature = r.expect(der::BIT_STRING)?.bits()?;
    let mut t = tbs.reader();
    t.optional(der::ctx(0))?;
    let serial = t.expect(der::INTEGER)?;
    t.expect(der::SEQUENCE)?;
    let issuer = t.expect(der::SEQUENCE)?;
    let validity = t.expect(der::SEQUENCE)?;
    let subject = t.expect(der::SEQUENCE)?;
    let spki = t.expect(der::SEQUENCE)?;
    let mut v = validity.reader();
    let not_before = v.next()?;
    let not_after = v.next()?;
    let mut extensions = Vec::new();
    while !t.is_empty() {
        let f = t.next()?;
        if f.tag != der::ctx(3) {
            continue;
        }
        let list = f.reader().expect(der::SEQUENCE)?;
        let mut lr = list.reader();
        while !lr.is_empty() {
            let ext = lr.expect(der::SEQUENCE)?;
            let mut er = ext.reader();
            let oid = er.expect(der::OID)?.oid()?;
            let mut critical = false;
            if let Some(b) = er.optional(der::BOOLEAN)? {
                critical = b.content.first().is_some_and(|&x| x != 0);
            }
            let value = er.expect(der::OCTET_STRING)?.content;
            extensions.push((oid, critical, value));
        }
    }
    Ok(Cert { tbs, sig_alg, signature, serial, issuer, subject, not_before, not_after, spki, extensions })
}

impl<'a> Cert<'a> {
    pub fn extension(&self, oid: &str) -> Option<&'a [u8]> {
        self.extensions.iter().find(|e| e.0 == oid).map(|e| e.2)
    }

    /// Subject key identifier: the extension, or the SHA-1 of the public key bits.
    pub fn subject_key_id(&self) -> Vec<u8> {
        if let Some(v) = self.extension(EXT_SUBJECT_KEY_ID) {
            if let Ok(t) = der::parse_one(v) {
                return t.content.to_vec();
            }
        }
        key_id(&self.spki)
    }
}

/// SHA-1 of the subjectPublicKey bits (method 1 of the key identifier rules).
pub(crate) fn key_id(spki: &Tlv) -> Vec<u8> {
    let mut r = spki.reader();
    let _ = r.next();
    match r.next().and_then(|b| b.bits().map(|x| x.to_vec())) {
        Ok(bits) => sha1(&bits).to_vec(),
        Err(_) => Vec::new(),
    }
}

/// First value of an attribute in a Name.
pub(crate) fn name_attr(name: &Tlv, oid: &str) -> Option<String> {
    let mut r = name.reader();
    while !r.is_empty() {
        let rdn = r.next().ok()?;
        let mut rr = rdn.reader();
        while !rr.is_empty() {
            let atv = rr.next().ok()?;
            let mut ar = atv.reader();
            let o = ar.next().ok()?.oid().ok()?;
            if o == oid {
                return der::decode_string(&ar.next().ok()?);
            }
        }
    }
    None
}

/// Display name of a Name: CN, else O, else OU.
pub(crate) fn display_name(name: &Tlv) -> String {
    name_attr(name, oids::CN)
        .or_else(|| name_attr(name, oids::O))
        .or_else(|| name_attr(name, oids::OU))
        .unwrap_or_default()
}

/// rfc822Name from a subjectAltName extension value.
fn san_email(v: &[u8]) -> Option<String> {
    let seq = der::parse_one(v).ok()?;
    let mut r = seq.reader();
    while !r.is_empty() {
        let g = r.next().ok()?;
        if g.tag == der::ctx_prim(1) {
            return Some(String::from_utf8_lossy(g.content).into_owned());
        }
    }
    None
}

pub fn cert_info(der_bytes: &[u8]) -> Result<CertInfo, String> {
    let c = parse_cert(der_bytes)?;
    let email = name_attr(&c.subject, oids::EMAIL)
        .or_else(|| c.extension(EXT_SUBJECT_ALT_NAME).and_then(san_email))
        .unwrap_or_default();
    let time = |t: &Tlv| der::parse_time(t).map(der::iso).unwrap_or_default();
    Ok(CertInfo {
        subject: display_name(&c.subject),
        organization: name_attr(&c.subject, oids::O).unwrap_or_default(),
        email,
        issuer: display_name(&c.issuer),
        issuer_org: name_attr(&c.issuer, oids::O).unwrap_or_default(),
        serial: hex(c.serial.uint_bytes()?),
        not_before: time(&c.not_before),
        not_after: time(&c.not_after),
        self_signed: c.issuer.raw == c.subject.raw && cert_signed_by(der_bytes, der_bytes),
        key_bits: spki_bits(&c.spki),
    })
}

/// True when `issuer`'s public key verifies the signature on `cert`.
pub fn cert_signed_by(cert: &[u8], issuer: &[u8]) -> bool {
    let (Ok(c), Ok(i)) = (parse_cert(cert), parse_cert(issuer)) else { return false };
    let Ok(key) = super::spki_key(&i.spki) else { return false };
    let Ok(alg_oid) = c.sig_alg.reader().expect(der::OID).and_then(|o| o.oid()) else { return false };
    // For plain rsaEncryption (rare in certificates) SHA-256 is assumed.
    let h = Hash::from_oid(&alg_oid).unwrap_or(Hash::Sha256);
    super::verify_any(&key, &c.sig_alg, h, &[c.tbs.raw], c.signature).unwrap_or(false)
}

// ---------------------------------------------------------------- creation

fn rdn(oid: &str, value: Vec<u8>) -> Vec<u8> {
    der::set_of(&[&der::seq(&[&der::oid(oid), &value])])
}

fn extension(oid: &str, critical: bool, value: &[u8]) -> Vec<u8> {
    if critical {
        der::seq(&[&der::oid(oid), &der::boolean(true), &der::octets(value)])
    } else {
        der::seq(&[&der::oid(oid), &der::octets(value)])
    }
}

/// DER SubjectPublicKeyInfo of an RSA key.
pub(crate) fn rsa_spki(key: &rsa::RsaPublicKey) -> Vec<u8> {
    let pk = der::seq(&[&der::uint(&key.n().to_bytes_be()), &der::uint(&key.e().to_bytes_be())]);
    der::seq(&[&der::alg(oids::RSA, Some(&der::null())), &der::bit_string(&pk)])
}

#[cfg(test)]
pub fn create_self_signed(
    cn: &str,
    org: &str,
    email: &str,
    valid_days: u32,
    now_unix: i64,
    bits: usize,
    rng: &mut Rng,
) -> Result<Identity, String> {
    create_cert(cn, org, email, valid_days, now_unix, bits, rng, None, false)
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub fn create_cert(
    cn: &str,
    org: &str,
    email: &str,
    valid_days: u32,
    now_unix: i64,
    bits: usize,
    rng: &mut Rng,
    issuer: Option<&Identity>,
    ca: bool,
) -> Result<Identity, String> {
    create_cert_with(cn, org, email, valid_days, now_unix, bits, rng, issuer, ca, &Sources::default(), false)
}

/// A new key and certificate, signed by itself or by `issuer`; `ca` makes a certificate that may
/// issue others, `ocsp_signing` that of an OCSP responder. `sources` says where its status can be asked.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub fn create_cert_with(
    cn: &str,
    org: &str,
    email: &str,
    valid_days: u32,
    now_unix: i64,
    bits: usize,
    rng: &mut Rng,
    issuer: Option<&Identity>,
    ca: bool,
    sources: &Sources,
    ocsp_signing: bool,
) -> Result<Identity, String> {
    create_cert_typed(cn, org, email, valid_days, now_unix, &format!("rsa{bits}"), rng, issuer, ca, sources, ocsp_signing)
}

/// As [`create_cert_with`], with a key type: `rsa<bits>` (1024 … 8192), `p256` or `p384` (ECDSA).
#[allow(clippy::too_many_arguments)]
pub fn create_cert_typed(
    cn: &str,
    org: &str,
    email: &str,
    valid_days: u32,
    now_unix: i64,
    key_type: &str,
    rng: &mut Rng,
    issuer: Option<&Identity>,
    ca: bool,
    sources: &Sources,
    ocsp_signing: bool,
) -> Result<Identity, String> {
    let (key, spki) = match key_type {
        "p256" | "p384" => {
            let curve = if key_type == "p256" { super::keys::P256 } else { super::keys::P384 };
            let key = super::PrivKey::new_ec(curve, rng)?;
            let spki = der::seq(&[&der::alg(oids::EC_PUBLIC_KEY, Some(&der::oid(curve))), &der::bit_string(&key.public())]);
            (key, spki)
        }
        t => {
            let bits: usize = t.strip_prefix("rsa").and_then(|b| b.parse().ok()).ok_or_else(|| format!("unknown key type: {t}"))?;
            if !(1024..=8192).contains(&bits) {
                return Err("key size must be between 1024 and 8192 bits".into());
            }
            let key = RsaPrivateKey::new(rng, bits).map_err(|e| format!("RSA key generation: {e}"))?;
            let spki = rsa_spki(&key.to_public_key());
            (super::PrivKey::Rsa(Box::new(key)), spki)
        }
    };

    let mut serial = [0u8; 16];
    rng.fill_bytes(&mut serial);
    serial[0] = (serial[0] & 0x7F) | 0x40; // positive, full 16 bytes

    let mut name_parts: Vec<Vec<u8>> = vec![rdn(oids::CN, der::utf8(cn))];
    if !org.is_empty() {
        name_parts.push(rdn(oids::O, der::utf8(org)));
    }
    if !email.is_empty() {
        name_parts.push(rdn(oids::EMAIL, der::ia5(email)));
    }
    let name = der::seq(&name_parts.iter().map(|v| v.as_slice()).collect::<Vec<_>>());

    let validity = der::seq(&[&der::time(now_unix), &der::time(now_unix + valid_days as i64 * 86_400)]);
    let ski = key_id(&der::parse_one(&spki)?);

    let mut exts = vec![
        extension(EXT_BASIC_CONSTRAINTS, true, &if ca { der::seq(&[&der::boolean(true)]) } else { der::seq(&[]) }),
        // digitalSignature (bit 0) + nonRepudiation (bit 1): 6 unused bits; a CA also signs
        // certificates and revocation lists (bits 5, 6).
        extension(EXT_KEY_USAGE, true, &if ca { vec![der::BIT_STRING, 2, 1, 0xC6] } else { vec![der::BIT_STRING, 2, 5, 0xE0] }),
        extension(
            EXT_EXT_KEY_USAGE,
            false,
            &if ocsp_signing { der::seq(&[&der::oid(EKU_OCSP)]) } else { der::seq(&[&der::oid(EKU_DOCUMENT_SIGNING), &der::oid(EKU_EMAIL_PROTECTION)]) },
        ),
        extension(EXT_SUBJECT_KEY_ID, false, &der::octets(&ski)),
    ];
    if !email.is_empty() {
        exts.push(extension(EXT_SUBJECT_ALT_NAME, false, &der::seq(&[&der::tlv(der::ctx_prim(1), email.as_bytes())])));
    }
    exts.extend(source_extensions(sources, ocsp_signing));
    let ext_list = der::seq(&exts.iter().map(|v| v.as_slice()).collect::<Vec<_>>());

    let signer = issuer.map_or(&key, |i| &i.key);
    let sig_alg = signer.sig_alg(false);
    let issuer_cert = issuer.map(|i| parse_cert(&i.cert)).transpose()?;
    let issuer_name = issuer_cert.as_ref().map_or(name.clone(), |c| c.subject.raw.to_vec());
    let tbs = der::seq(&[
        &der::tlv(der::ctx(0), &der::small_int(2)),
        &der::uint(&serial),
        &sig_alg,
        &issuer_name,
        &validity,
        &name,
        &spki,
        &der::tlv(der::ctx(3), &ext_list),
    ]);
    let signature = signer.sign(&tbs)?;
    let cert = der::seq(&[&tbs, &sig_alg, &der::bit_string(&signature)]);
    let chain = issuer.map(|i| std::iter::once(i.cert.clone()).chain(i.chain.iter().cloned()).collect()).unwrap_or_default();
    Ok(Identity { cert, chain, key })
}
