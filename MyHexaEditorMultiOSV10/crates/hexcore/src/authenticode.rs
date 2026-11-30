//! Authenticode: the signatures of a PE file, parsed and verified offline (no trust store, no network) — on the
//! desktop and in the WebAssembly build alike.
//!
//! The certificate table (the security data directory: a file offset) holds WIN_CERTIFICATE entries; type 2 is a
//! PKCS#7 ContentInfo with SignedData whose content is SpcIndirectDataContent (the PE image digest). Checked:
//!   1. the image digest: the file hashed without the checksum field, the certificate table directory entry and the
//!      certificate table (the contiguous form signtool and Windows use; when that does not match, the section-ordered
//!      form of Microsoft's specification: headers, sections by file offset, the rest) against the DigestInfo of
//!      SpcIndirectDataContent; MD5, SHA-1, SHA-224, SHA-256, SHA-384, SHA-512;
//!   2. the SignerInfo: the messageDigest authenticated attribute against the hash of the content (the value bytes of
//!      SpcIndirectDataContent) and the signature over the DER SET of the authenticated attributes (or over the
//!      content digest when there are none) with the signer certificate's key: RSA PKCS#1 v1.5 (MD5, SHA-1, SHA-2)
//!      and ECDSA P-256 / P-384;
//!   3. the certificate chain inside the signature: each certificate's signature by its issuer (by name, the one
//!      whose key verifies it), up to a self-signed certificate or one whose issuer is not present; validity periods
//!      against the timestamp (else the signingTime attribute, else `now` from the caller);
//!   4. countersignatures in the unsigned attributes: PKCS#9 countersignature (1.2.840.113549.1.9.6, the signingTime
//!      and messageDigest of the signer's encrypted digest) and RFC 3161 timestamp tokens (1.3.6.1.4.1.311.3.3.1:
//!      TSTInfo messageImprint and genTime, the token's own SignerInfo and certificates);
//!   5. nested signatures (1.3.6.1.4.1.311.2.4.1, e.g. SHA-1 + SHA-256 dual signing), each verified the same way;
//!   6. certificate purposes: the signer certificate's extended key usage allows code signing (or it has none, or
//!      anyExtendedKeyUsage), a TSA certificate's lists timeStamping; every issuer in a chain is a CA
//!      (basicConstraints cA, keyUsage keyCertSign when present, pathLenConstraint; a v1 certificate counts as one);
//!   7. revocation, offline: the CRLs embedded in the SignedData (and in a timestamp token), verified with the
//!      issuer's key — a listed serial revoked on or before the checked time fails the chain, one revoked after it is
//!      reported; without an embedded CRL the status is "no CRL" (OCSP and CRL downloads are not done, by design);
//!   8. page hashes: SpcPeImagePageHashes v1 (SHA-1) / v2 (SHA-256) in SpcPeImageData's SpcSerializedObject,
//!      compared page by page with the file (signtool's layout: the header page without the checksum and the
//!      certificate table entry, 4 KiB pages of each section's raw data zero-padded, then the end offset).
//! Not checked: trust (whether the chain ends at a trusted root: "chain ends at <subject>, self-signed yes / no" is
//! reported instead) and online revocation. RSA-PSS and other curves are reported as unsupported. Every read is
//! bounds-checked; malformed data gives errors in the report, never a panic.
use crate::doc::Bytes;
use crate::util::hex_string;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ops::Range;

// ───────── DER reading (also used by the YARA pe module)

/// One element at `at` within `b`: (tag, start of the element, content).
pub(crate) fn tlv(b: &[u8], at: usize) -> Option<(u8, usize, Range<usize>)> {
    let tag = *b.get(at)?;
    let first = *b.get(at + 1)?;
    let (len, header) = if first < 0x80 {
        (first as usize, 2)
    } else {
        let n = (first & 0x7F) as usize;
        if n == 0 || n > 4 {
            return None;
        }
        let mut l = 0usize;
        for k in 0..n {
            l = (l << 8) | *b.get(at + 2 + k)? as usize;
        }
        (l, 2 + n)
    };
    let start = at + header;
    let end = start.checked_add(len)?;
    (end <= b.len()).then_some((tag, at, start..end))
}

/// The elements inside a constructed element's content.
pub(crate) fn children(b: &[u8], r: &Range<usize>) -> Vec<(u8, usize, Range<usize>)> {
    let inner = &b[..r.end.min(b.len())];
    let mut out = Vec::new();
    let mut at = r.start;
    while at < r.end && out.len() < 4096 {
        let Some(e) = tlv(inner, at) else { break };
        at = e.2.end;
        out.push(e);
    }
    out
}

/// The whole element (header and content).
fn whole(e: &(u8, usize, Range<usize>)) -> Range<usize> {
    e.1..e.2.end
}

pub(crate) fn oid(b: &[u8]) -> String {
    let mut parts: Vec<u64> = Vec::new();
    let mut v = 0u64;
    for (i, &x) in b.iter().enumerate() {
        v = (v << 7) | (x & 0x7F) as u64;
        if x & 0x80 == 0 {
            if parts.is_empty() {
                let first = if v < 80 { v / 40 } else { 2 };
                parts.push(first);
                parts.push(v - first * 40);
            } else {
                parts.push(v);
            }
            v = 0;
        }
        if i > 64 {
            break;
        }
    }
    parts.iter().map(|p| p.to_string()).collect::<Vec<_>>().join(".")
}

/// The OID inside an AlgorithmIdentifier (or any SEQUENCE starting with one).
fn first_oid(b: &[u8], e: &(u8, usize, Range<usize>)) -> Option<String> {
    let k = children(b, &e.2).into_iter().next().filter(|x| x.0 == 6)?;
    Some(oid(&b[k.2]))
}

fn short_name(oid: &str) -> String {
    match oid {
        "2.5.4.3" => "CN",
        "2.5.4.4" => "SN",
        "2.5.4.5" => "serialNumber",
        "2.5.4.6" => "C",
        "2.5.4.7" => "L",
        "2.5.4.8" => "ST",
        "2.5.4.9" => "street",
        "2.5.4.10" => "O",
        "2.5.4.11" => "OU",
        "2.5.4.12" => "title",
        "2.5.4.17" => "postalCode",
        "2.5.4.42" => "GN",
        "1.2.840.113549.1.9.1" => "emailAddress",
        "1.3.6.1.4.1.311.60.2.1.3" => "jurisdictionC",
        "2.5.4.15" => "businessCategory",
        other => return other.to_string(),
    }
    .to_string()
}

/// Signature and key algorithm names (OpenSSL's long names).
pub(crate) fn algorithm_name(oid: &str) -> String {
    match oid {
        "1.2.840.113549.1.1.1" => "rsaEncryption",
        "1.2.840.113549.1.1.4" => "md5WithRSAEncryption",
        "1.2.840.113549.1.1.5" => "sha1WithRSAEncryption",
        "1.2.840.113549.1.1.11" => "sha256WithRSAEncryption",
        "1.2.840.113549.1.1.12" => "sha384WithRSAEncryption",
        "1.2.840.113549.1.1.13" => "sha512WithRSAEncryption",
        "1.2.840.113549.1.1.14" => "sha224WithRSAEncryption",
        "1.2.840.113549.1.1.10" => "rsassaPss",
        "1.3.14.3.2.29" => "sha1WithRSA",
        "1.2.840.10045.2.1" => "id-ecPublicKey",
        "1.2.840.10045.4.1" => "ecdsa-with-SHA1",
        "1.2.840.10045.4.3.1" => "ecdsa-with-SHA224",
        "1.2.840.10045.4.3.2" => "ecdsa-with-SHA256",
        "1.2.840.10045.4.3.3" => "ecdsa-with-SHA384",
        "1.2.840.10045.4.3.4" => "ecdsa-with-SHA512",
        "1.2.840.10040.4.3" => "dsaWithSHA1",
        "1.2.840.10040.4.1" => "dsaEncryption",
        other => return other.to_string(),
    }
    .to_string()
}

/// A Name as OpenSSL's one-line form: /C=US/O=Example/CN=Example. BMPString values are UTF-16BE.
pub(crate) fn name(b: &[u8], r: &Range<usize>) -> String {
    let mut out = String::new();
    for set in children(b, r) {
        for atv in children(b, &set.2) {
            let parts = children(b, &atv.2);
            if let (Some(k), Some(v)) = (parts.first(), parts.get(1)) {
                out.push('/');
                out.push_str(&short_name(&oid(&b[k.2.clone()])));
                out.push('=');
                out.push_str(&text(v.0, &b[v.2.clone()]));
            }
        }
    }
    out
}

/// A directory string: BMPString (0x1E) as UTF-16BE, the others as UTF-8 / Latin-1.
fn text(tag: u8, b: &[u8]) -> String {
    if tag == 0x1E || tag == 0x80 {
        let units: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        return String::from_utf16_lossy(&units);
    }
    String::from_utf8_lossy(b).into_owned()
}

/// Days since 1970-01-01 of a civil date.
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// UTCTime / GeneralizedTime as seconds since 1970 (fractions of a second ignored).
pub(crate) fn time(tag: u8, s: &[u8]) -> Option<i64> {
    let digits: Vec<i64> = s.iter().take_while(|c| c.is_ascii_digit()).map(|c| (c - b'0') as i64).collect();
    let num = |i: usize, n: usize| -> Option<i64> { Some(digits.get(i..i + n)?.iter().fold(0, |v, d| v * 10 + d)) };
    let (year, rest) = match tag {
        0x17 => {
            let yy = num(0, 2)?;
            (if yy < 50 { 2000 + yy } else { 1900 + yy }, 2)
        }
        0x18 => (num(0, 4)?, 4),
        _ => return None,
    };
    let (mo, d, h, mi) = (num(rest, 2)?, num(rest + 2, 2)?, num(rest + 4, 2)?, num(rest + 6, 2)?);
    let sec = num(rest + 8, 2).unwrap_or(0);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days(year, mo, d) * 86400 + h * 3600 + mi * 60 + sec)
}

fn strip_zeros(b: &[u8]) -> &[u8] {
    let skip = b.iter().take_while(|&&x| x == 0).count().min(b.len().saturating_sub(1));
    &b[skip..]
}

fn hex(b: &[u8]) -> String {
    hex_string(b, false)
}

// ───────── certificates

#[derive(Clone, Debug)]
pub enum Key {
    Rsa { n: Vec<u8>, e: Vec<u8> },
    Ec { curve: String, point: Vec<u8> },
    Other(String),
}

/// An X.509 certificate.
#[derive(Clone, Debug)]
pub struct Cert {
    pub der: Vec<u8>,
    tbs: Range<usize>,
    pub version: i64,
    /// "01:ab:…" (leading zero bytes dropped)
    pub serial: String,
    serial_raw: Vec<u8>,
    pub issuer: String,
    pub subject: String,
    issuer_der: Vec<u8>,
    subject_der: Vec<u8>,
    pub not_before: Option<i64>,
    pub not_after: Option<i64>,
    /// the signature algorithm name and OID
    pub algorithm: String,
    pub algorithm_oid: String,
    signature: Vec<u8>,
    key: Key,
    pub key_algorithm: String,
    /// the subject key identifier extension
    ski: Option<Vec<u8>>,
    /// extended key usage OIDs (None: no such extension)
    pub eku: Option<Vec<String>>,
    /// basicConstraints: (cA, pathLenConstraint) (None: no such extension)
    pub basic: Option<(bool, Option<i64>)>,
    /// keyUsage bits, bit 0 = digitalSignature … 5 = keyCertSign, 6 = cRLSign (None: no such extension)
    pub key_usage: Option<u16>,
    /// it has an extensions field (an X.509 v3 certificate with extensions)
    pub has_extensions: bool,
}

impl Cert {
    pub fn thumbprint(&self) -> String {
        hex(&digest("sha1", &[&self.der]).unwrap_or_default())
    }
    pub fn self_issued(&self) -> bool {
        self.issuer_der == self.subject_der
    }
    pub fn key_bits(&self) -> Option<usize> {
        match &self.key {
            Key::Rsa { n, .. } => {
                let n = strip_zeros(n);
                Some(n.len() * 8 - n.first().map_or(8, |b| b.leading_zeros() as usize))
            }
            Key::Ec { curve, .. } => match curve.as_str() {
                "1.2.840.10045.3.1.7" => Some(256),
                "1.3.132.0.34" => Some(384),
                "1.3.132.0.35" => Some(521),
                _ => None,
            },
            Key::Other(_) => None,
        }
    }
}

/// A SubjectPublicKeyInfo's key and its algorithm OID.
fn public_key(der: &[u8], spki: &Range<usize>) -> Option<(Key, String)> {
    let sk = children(der, spki);
    let key_alg = sk.first().filter(|a| a.0 == 0x30)?;
    let key_oid = first_oid(der, key_alg)?;
    let bits = sk.get(1).filter(|b| b.0 == 3)?;
    let key_bytes = der.get(bits.2.start + 1..bits.2.end)?;
    let key = match key_oid.as_str() {
        "1.2.840.113549.1.1.1" | "1.2.840.113549.1.1.10" => (|| {
            let (0x30, _, r) = tlv(key_bytes, 0)? else { return None };
            let k = children(key_bytes, &r);
            let (n, e) = (k.first().filter(|x| x.0 == 2)?, k.get(1).filter(|x| x.0 == 2)?);
            Some(Key::Rsa { n: strip_zeros(&key_bytes[n.2.clone()]).to_vec(), e: strip_zeros(&key_bytes[e.2.clone()]).to_vec() })
        })()
        .unwrap_or(Key::Other(key_oid.clone())),
        "1.2.840.10045.2.1" => match children(der, &key_alg.2).get(1).filter(|p| p.0 == 6) {
            Some(p) => Key::Ec { curve: oid(&der[p.2.clone()]), point: key_bytes.to_vec() },
            None => Key::Other(key_oid.clone()),
        },
        _ => Key::Other(key_oid.clone()),
    };
    Some((key, key_oid))
}

/// A certificate (`der` is exactly its element).
pub fn parse_cert(der: &[u8]) -> Option<Cert> {
    let (0x30, _, body) = tlv(der, 0)? else { return None };
    let top = children(der, &body);
    let tbs = top.first().filter(|t| t.0 == 0x30)?;
    let algorithm_oid = first_oid(der, top.get(1)?)?;
    let sig = top.get(2).filter(|s| s.0 == 3)?;
    let signature = der.get(sig.2.start + 1..sig.2.end)?.to_vec();
    let f = children(der, &tbs.2);
    let mut i = 0;
    let mut version = 1;
    if f.first()?.0 == 0xA0 {
        if let Some(v) = children(der, &f[0].2).first() {
            version = der[v.2.clone()].iter().take(4).fold(0i64, |a, &x| (a << 8) | x as i64) + 1;
        }
        i = 1;
    }
    let serial = f.get(i).filter(|s| s.0 == 2)?;
    let serial_raw = der[serial.2.clone()].to_vec();
    let serial = strip_zeros(&serial_raw).iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(":");
    let issuer = f.get(i + 2)?;
    let validity = children(der, &f.get(i + 3)?.2);
    let subject = f.get(i + 4)?;
    let t = |k: usize| validity.get(k).and_then(|v| time(v.0, &der[v.2.clone()]));
    // the public key (a malformed one still gives the certificate, with a key nothing verifies against)
    let (key, key_oid) = f.get(i + 5).filter(|s| s.0 == 0x30).and_then(|spki| public_key(der, &spki.2)).unwrap_or((Key::Other(String::new()), String::new()));
    // extensions: [3] { SEQUENCE OF Extension { extnID, critical, extnValue OCTET STRING } }
    let (mut ski, mut eku, mut basic, mut key_usage, mut has_extensions) = (None, None, None, None, false);
    if let Some(ext) = f.iter().skip(i + 6).find(|e| e.0 == 0xA3) {
        if let Some(list) = children(der, &ext.2).into_iter().next() {
            has_extensions = true;
            for e in children(der, &list.2) {
                let parts = children(der, &e.2);
                let (Some(id), Some(v)) = (parts.first().filter(|p| p.0 == 6), parts.last().filter(|v| v.0 == 4)) else { continue };
                let inner = &der[v.2.clone()];
                let Some((tag, _, r)) = tlv(inner, 0) else { continue };
                match oid(&der[id.2.clone()]).as_str() {
                    "2.5.29.14" if tag == 4 => ski = Some(inner[r].to_vec()),
                    "2.5.29.37" if tag == 0x30 => eku = Some(children(inner, &r).iter().filter(|x| x.0 == 6).map(|x| oid(&inner[x.2.clone()])).collect()),
                    "2.5.29.19" if tag == 0x30 => {
                        let k = children(inner, &r);
                        let ca = k.iter().find(|x| x.0 == 1).is_some_and(|x| inner.get(x.2.start).is_some_and(|&b| b != 0));
                        let path = k.iter().find(|x| x.0 == 2).map(|x| inner[x.2.clone()].iter().take(4).fold(0i64, |a, &b| (a << 8) | b as i64));
                        basic = Some((ca, path));
                    }
                    "2.5.29.15" if tag == 3 => {
                        let b = &inner[r];
                        let bits = b.iter().skip(1).take(2).enumerate().fold(0u16, |acc, (k, &byte)| {
                            (0..8).fold(acc, |a, n| if byte & (0x80 >> n) != 0 { a | 1 << (k * 8 + n) } else { a })
                        });
                        key_usage = Some(bits);
                    }
                    _ => {}
                }
            }
        }
    }
    Some(Cert {
        der: der.to_vec(),
        tbs: whole(tbs),
        version,
        serial,
        serial_raw,
        issuer: name(der, &issuer.2),
        subject: name(der, &subject.2),
        issuer_der: der[whole(issuer)].to_vec(),
        subject_der: der[whole(subject)].to_vec(),
        not_before: t(0),
        not_after: t(1),
        algorithm: algorithm_name(&algorithm_oid),
        algorithm_oid,
        signature,
        key_algorithm: algorithm_name(&key_oid),
        key,
        ski,
        eku,
        basic,
        key_usage,
        has_extensions,
    })
}

// ───────── hashes and signatures

/// The digest algorithm name of an OID (md5, sha1, sha224, sha256, sha384, sha512).
fn hash_of_oid(oid: &str) -> Option<&'static str> {
    Some(match oid {
        "1.2.840.113549.2.5" => "md5",
        "1.3.14.3.2.26" => "sha1",
        "2.16.840.1.101.3.4.2.4" => "sha224",
        "2.16.840.1.101.3.4.2.1" => "sha256",
        "2.16.840.1.101.3.4.2.2" => "sha384",
        "2.16.840.1.101.3.4.2.3" => "sha512",
        _ => return None,
    })
}

/// The digest and key type of a signature algorithm OID ("rsa" / "ec"); None for a plain key algorithm.
fn signature_alg(oid: &str) -> Option<(&'static str, &'static str)> {
    Some(match oid {
        "1.2.840.113549.1.1.4" => ("md5", "rsa"),
        "1.2.840.113549.1.1.5" | "1.3.14.3.2.29" => ("sha1", "rsa"),
        "1.2.840.113549.1.1.14" => ("sha224", "rsa"),
        "1.2.840.113549.1.1.11" => ("sha256", "rsa"),
        "1.2.840.113549.1.1.12" => ("sha384", "rsa"),
        "1.2.840.113549.1.1.13" => ("sha512", "rsa"),
        "1.2.840.10045.4.1" => ("sha1", "ec"),
        "1.2.840.10045.4.3.1" => ("sha224", "ec"),
        "1.2.840.10045.4.3.2" => ("sha256", "ec"),
        "1.2.840.10045.4.3.3" => ("sha384", "ec"),
        "1.2.840.10045.4.3.4" => ("sha512", "ec"),
        _ => return None,
    })
}

enum Hasher {
    Md5(md5::Md5),
    Sha1(sha1::Sha1),
    Sha224(sha2::Sha224),
    Sha256(sha2::Sha256),
    Sha384(sha2::Sha384),
    Sha512(sha2::Sha512),
}

impl Hasher {
    fn new(alg: &str) -> Option<Hasher> {
        use sha2::Digest;
        Some(match alg {
            "md5" => Hasher::Md5(md5::Md5::new()),
            "sha1" => Hasher::Sha1(sha1::Sha1::new()),
            "sha224" => Hasher::Sha224(sha2::Sha224::new()),
            "sha256" => Hasher::Sha256(sha2::Sha256::new()),
            "sha384" => Hasher::Sha384(sha2::Sha384::new()),
            "sha512" => Hasher::Sha512(sha2::Sha512::new()),
            _ => return None,
        })
    }
    fn update(&mut self, b: &[u8]) {
        use sha2::Digest;
        match self {
            Hasher::Md5(h) => h.update(b),
            Hasher::Sha1(h) => h.update(b),
            Hasher::Sha224(h) => h.update(b),
            Hasher::Sha256(h) => h.update(b),
            Hasher::Sha384(h) => h.update(b),
            Hasher::Sha512(h) => h.update(b),
        }
    }
    fn finish(self) -> Vec<u8> {
        use sha2::Digest;
        match self {
            Hasher::Md5(h) => h.finalize().to_vec(),
            Hasher::Sha1(h) => h.finalize().to_vec(),
            Hasher::Sha224(h) => h.finalize().to_vec(),
            Hasher::Sha256(h) => h.finalize().to_vec(),
            Hasher::Sha384(h) => h.finalize().to_vec(),
            Hasher::Sha512(h) => h.finalize().to_vec(),
        }
    }
}

fn digest(alg: &str, parts: &[&[u8]]) -> Option<Vec<u8>> {
    let mut h = Hasher::new(alg)?;
    for p in parts {
        h.update(p);
    }
    Some(h.finish())
}

/// A signature over `hashed` (the `alg` digest of the signed bytes) by `key`. Err: the key or curve is not supported.
fn verify_signature(key: &Key, alg: &str, hashed: &[u8], sig: &[u8]) -> Result<bool, String> {
    match key {
        Key::Rsa { n, e } => Ok(rsa_pkcs1(n, e, alg, hashed, sig)),
        Key::Ec { curve, point } => {
            use p256::ecdsa::signature::hazmat::PrehashVerifier;
            match curve.as_str() {
                "1.2.840.10045.3.1.7" => {
                    let Ok(vk) = p256::ecdsa::VerifyingKey::from_sec1_bytes(point) else { return Ok(false) };
                    let Ok(s) = p256::ecdsa::Signature::from_der(sig) else { return Ok(false) };
                    Ok(vk.verify_prehash(hashed, &s).is_ok())
                }
                "1.3.132.0.34" => {
                    let Ok(vk) = p384::ecdsa::VerifyingKey::from_sec1_bytes(point) else { return Ok(false) };
                    let Ok(s) = p384::ecdsa::Signature::from_der(sig) else { return Ok(false) };
                    Ok(vk.verify_prehash(hashed, &s).is_ok())
                }
                other => Err(format!("unsupported curve {other}")),
            }
        }
        Key::Other(oid) => Err(format!("unsupported key {}", algorithm_name(oid))),
    }
}

/// RSASSA-PKCS1-v1_5: s^e mod n is 00 01 FF… 00 DigestInfo { alg, hashed } (the NULL parameters optional).
fn rsa_pkcs1(n: &[u8], e: &[u8], alg: &str, hashed: &[u8], sig: &[u8]) -> bool {
    use rsa::BigUint;
    let (nn, ee, s) = (BigUint::from_bytes_be(n), BigUint::from_bytes_be(e), BigUint::from_bytes_be(sig));
    if n.is_empty() || s >= nn || n.len() > 2048 {
        return false;
    }
    let m = s.modpow(&ee, &nn).to_bytes_be();
    if m.len() > n.len() {
        return false;
    }
    let mut em = vec![0u8; n.len() - m.len()];
    em.extend(m);
    if em.len() < 11 || em[0] != 0 || em[1] != 1 {
        return false;
    }
    let Some(sep) = em[2..].iter().position(|&b| b != 0xFF).map(|p| p + 2) else { return false };
    if em[sep] != 0 || sep < 10 {
        return false;
    }
    let di = &em[sep + 1..];
    let Some((0x30, _, r)) = tlv(di, 0) else { return false };
    if r.end != di.len() {
        return false;
    }
    let k = children(di, &r);
    let (Some(a), Some(d)) = (k.first(), k.get(1)) else { return false };
    let alg_ok = a.0 == 0x30 && first_oid(di, a).as_deref().and_then(hash_of_oid) == Some(alg);
    alg_ok && d.0 == 4 && &di[d.2.clone()] == hashed
}

// ───────── chains: signatures, purposes, CA constraints, revocation by embedded CRLs

pub const EKU_CODE_SIGNING: &str = "1.3.6.1.5.5.7.3.3";
pub const EKU_TIME_STAMPING: &str = "1.3.6.1.5.5.7.3.8";
const EKU_ANY: &str = "2.5.29.37.0";

/// The name of an extended key usage OID.
pub fn eku_name(oid: &str) -> String {
    match oid {
        "1.3.6.1.5.5.7.3.1" => "serverAuth",
        "1.3.6.1.5.5.7.3.2" => "clientAuth",
        "1.3.6.1.5.5.7.3.3" => "codeSigning",
        "1.3.6.1.5.5.7.3.4" => "emailProtection",
        "1.3.6.1.5.5.7.3.8" => "timeStamping",
        "1.3.6.1.5.5.7.3.9" => "OCSPSigning",
        "2.5.29.37.0" => "anyExtendedKeyUsage",
        "1.3.6.1.4.1.311.10.3.6" => "msNtSystemComponent",
        "1.3.6.1.4.1.311.61.1.1" => "msKernelModeCodeSigning",
        "1.3.6.1.4.1.311.2.1.22" => "msCommercialCodeSigning",
        other => return other.to_string(),
    }
    .to_string()
}

/// A certificate revocation list embedded in a SignedData.
#[derive(Clone, Debug)]
pub struct Crl {
    der: Vec<u8>,
    tbs: Range<usize>,
    algorithm_oid: String,
    signature: Vec<u8>,
    issuer_der: Vec<u8>,
    pub issuer: String,
    pub this_update: Option<i64>,
    pub next_update: Option<i64>,
    /// (serial without leading zeros, revocation date)
    revoked: Vec<(Vec<u8>, Option<i64>)>,
}

/// A CertificateList (`der` is exactly its element).
pub fn parse_crl(der: &[u8]) -> Option<Crl> {
    let (0x30, _, body) = tlv(der, 0)? else { return None };
    let top = children(der, &body);
    let tbs = top.first().filter(|t| t.0 == 0x30)?;
    let algorithm_oid = first_oid(der, top.get(1)?)?;
    let sig = top.get(2).filter(|s| s.0 == 3)?;
    let f = children(der, &tbs.2);
    // version (optional INTEGER), signature, issuer, thisUpdate, nextUpdate (optional), revokedCertificates (optional)
    let i = usize::from(f.first()?.0 == 2);
    let issuer = f.get(i + 1).filter(|n| n.0 == 0x30)?;
    let times: Vec<i64> = f.iter().skip(i + 2).take(2).filter(|x| x.0 == 0x17 || x.0 == 0x18).filter_map(|x| time(x.0, &der[x.2.clone()])).collect();
    let mut revoked = Vec::new();
    if let Some(list) = f.iter().skip(i + 2).find(|x| x.0 == 0x30) {
        for entry in children(der, &list.2).into_iter().take(100_000) {
            let k = children(der, &entry.2);
            if let Some(serial) = k.first().filter(|x| x.0 == 2) {
                let date = k.get(1).and_then(|d| time(d.0, &der[d.2.clone()]));
                revoked.push((strip_zeros(&der[serial.2.clone()]).to_vec(), date));
            }
        }
    }
    Some(Crl {
        der: der.to_vec(),
        tbs: whole(tbs),
        algorithm_oid,
        signature: der.get(sig.2.start + 1..sig.2.end)?.to_vec(),
        issuer: name(der, &issuer.2),
        issuer_der: der[whole(issuer)].to_vec(),
        this_update: times.first().copied(),
        next_update: times.get(1).copied(),
        revoked,
    })
}

/// A certificate's revocation status from the CRLs inside the signature (no online check: offline by design).
#[derive(Clone, Debug, PartialEq)]
pub enum Revocation {
    /// no CRL of its issuer is embedded
    NoCrl,
    /// a CRL of its issuer is embedded but none verifies with the issuer's key
    CrlUnverified,
    /// an embedded, verified CRL does not list it
    NotRevoked,
    /// listed, revoked on or before the checked time (or no time to compare with)
    Revoked(Option<i64>),
    /// listed, but revoked after the checked (timestamp) time
    RevokedAfter(Option<i64>),
}

impl Revocation {
    pub fn code(&self) -> &'static str {
        match self {
            Revocation::NoCrl => "noCrl",
            Revocation::CrlUnverified => "crlUnverified",
            Revocation::NotRevoked => "notRevoked",
            Revocation::Revoked(_) => "revoked",
            Revocation::RevokedAfter(_) => "revokedAfter",
        }
    }
    pub fn date(&self) -> Option<i64> {
        match self {
            Revocation::Revoked(d) | Revocation::RevokedAfter(d) => *d,
            _ => None,
        }
    }
}

/// One certificate of a chain and how it checks out.
#[derive(Clone, Debug)]
pub struct Link {
    pub cert: Cert,
    /// verified by its issuer's key (by its own when self-signed); None: the issuer is not in the signature or the
    /// algorithm is not supported (`error`)
    pub signature_ok: Option<bool>,
    pub self_signed: bool,
    /// inside its validity period at the checked time (None: no time to check against)
    pub time_valid: Option<bool>,
    pub error: Option<String>,
    /// the first link: its extended key usage allows the purpose (code signing; time stamping for a TSA)
    pub eku_ok: Option<bool>,
    /// a link that issued the one before it: basicConstraints cA, keyUsage keyCertSign and the path length allow it
    /// (an X.509 v1 certificate without extensions counts as a CA)
    pub ca_ok: Option<bool>,
    pub revocation: Revocation,
}

#[derive(Clone, Debug, Default)]
pub struct Chain {
    pub links: Vec<Link>,
}

impl Chain {
    /// No certificate signature, purpose or CA constraint failed and nothing was revoked before the checked time
    /// (missing issuers and missing CRLs are not failures).
    pub fn ok(&self) -> bool {
        self.links
            .iter()
            .all(|l| l.signature_ok != Some(false) && l.eku_ok != Some(false) && l.ca_ok != Some(false) && !matches!(l.revocation, Revocation::Revoked(_)))
    }
    pub fn self_signed(&self) -> bool {
        self.links.last().is_some_and(|l| l.self_signed)
    }
    pub fn end(&self) -> Option<&Cert> {
        self.links.last().map(|l| &l.cert)
    }
    pub fn time_valid(&self) -> Option<bool> {
        let v: Vec<bool> = self.links.iter().filter_map(|l| l.time_valid).collect();
        (!v.is_empty()).then(|| v.iter().all(|&x| x))
    }
    pub fn eku_ok(&self) -> Option<bool> {
        self.links.first().and_then(|l| l.eku_ok)
    }
    pub fn ca_ok(&self) -> Option<bool> {
        let v: Vec<bool> = self.links.iter().filter_map(|l| l.ca_ok).collect();
        (!v.is_empty()).then(|| v.iter().all(|&x| x))
    }
    /// Some certificate is revoked before the checked time.
    pub fn revoked(&self) -> bool {
        self.links.iter().any(|l| matches!(l.revocation, Revocation::Revoked(_)))
    }
}

/// `child` signed by `issuer`'s key.
fn cert_signed_by(child: &Cert, issuer: &Cert) -> Result<bool, String> {
    signed_by(&child.algorithm_oid, &child.algorithm, &child.der[child.tbs.clone()], &child.signature, issuer)
}

fn signed_by(alg_oid: &str, alg_name: &str, tbs: &[u8], signature: &[u8], issuer: &Cert) -> Result<bool, String> {
    let Some((alg, _)) = signature_alg(alg_oid) else { return Err(format!("unsupported algorithm {alg_name}")) };
    let hashed = digest(alg, &[tbs]).unwrap_or_default();
    verify_signature(&issuer.key, alg, &hashed, signature)
}

/// The extended key usage of a leaf allows `purpose`: code signing also with no EKU or with anyExtendedKeyUsage;
/// time stamping only when listed.
fn eku_allows(c: &Cert, purpose: &str) -> bool {
    match &c.eku {
        None => purpose == EKU_CODE_SIGNING,
        Some(list) => list.iter().any(|o| o == purpose || (purpose == EKU_CODE_SIGNING && o == EKU_ANY)),
    }
}

/// `c` may issue certificates with `below` CA certificates between it and the leaf.
fn may_issue(c: &Cert, below: usize) -> bool {
    if !c.has_extensions {
        return true;
    }
    let Some((true, path)) = c.basic else { return false };
    c.key_usage.is_none_or(|k| k & (1 << 5) != 0) && path.is_none_or(|p| below as i64 <= p)
}

/// The revocation status of `c` from the CRLs of its issuer that verify with an issuer key in `pool`.
fn revocation(c: &Cert, pool: &[Cert], crls: &[Crl], at: Option<i64>) -> Revocation {
    let mine: Vec<&Crl> = crls.iter().filter(|r| r.issuer_der == c.issuer_der).collect();
    if mine.is_empty() {
        return Revocation::NoCrl;
    }
    let crl_ok = |r: &Crl| {
        pool.iter()
            .filter(|i| i.subject_der == r.issuer_der)
            .any(|i| matches!(signed_by(&r.algorithm_oid, &r.algorithm_oid, &r.der[r.tbs.clone()], &r.signature, i), Ok(true)))
    };
    let verified: Vec<&Crl> = mine.into_iter().filter(|r| crl_ok(r)).collect();
    if verified.is_empty() {
        return Revocation::CrlUnverified;
    }
    let serial = strip_zeros(&c.serial_raw);
    match verified.iter().flat_map(|r| r.revoked.iter()).find(|(s, _)| s.as_slice() == serial) {
        None => Revocation::NotRevoked,
        Some((_, date)) => match (date, at) {
            (Some(d), Some(t)) if *d > t => Revocation::RevokedAfter(Some(*d)),
            _ => Revocation::Revoked(*date),
        },
    }
}

/// The chain from `pool[start]` up through the issuers present in `pool`, for `purpose` (an EKU OID).
fn build_chain(pool: &[Cert], crls: &[Crl], start: usize, at: Option<i64>, purpose: &str) -> Chain {
    let mut links: Vec<Link> = Vec::new();
    let mut seen = vec![start];
    let mut cur = start;
    let valid = |c: &Cert| at.map(|t| c.not_before.is_none_or(|nb| nb <= t) && c.not_after.is_none_or(|na| t <= na));
    for depth in 0..16 {
        let c = &pool[cur];
        // CA certificates between this one and the leaf (for the path length constraint)
        let below = links.iter().skip(1).filter(|l| !l.cert.self_issued()).count();
        let link = |signature_ok: Option<bool>, self_signed: bool, error: Option<String>| Link {
            cert: c.clone(),
            signature_ok,
            self_signed,
            time_valid: valid(c),
            error,
            eku_ok: (depth == 0).then(|| eku_allows(c, purpose)),
            // CA constraints for the certificates that issued another one (a self-signed leaf only signs itself)
            ca_ok: (depth > 0).then(|| may_issue(c, below)),
            revocation: if self_signed { Revocation::NoCrl } else { revocation(c, pool, crls, at) },
        };
        if c.self_issued() {
            let r = cert_signed_by(c, c);
            let ok = r.as_ref().ok().copied();
            links.push(link(ok, ok == Some(true), r.err()));
            break;
        }
        // the issuers by name; the one whose key verifies the certificate first
        let candidates: Vec<usize> = (0..pool.len()).filter(|&k| !seen.contains(&k) && pool[k].subject_der == c.issuer_der).collect();
        let checked: Vec<(usize, Result<bool, String>)> = candidates.iter().map(|&k| (k, cert_signed_by(c, &pool[k]))).collect();
        let pick = checked.iter().find(|x| matches!(x.1, Ok(true))).or(checked.first()).cloned();
        match pick {
            Some((k, r)) => {
                links.push(link(r.as_ref().ok().copied(), false, r.err()));
                seen.push(k);
                cur = k;
            }
            None => {
                links.push(link(None, false, Some("issuer not present".into())));
                break;
            }
        }
    }
    Chain { links }
}

// ───────── PKCS#7

struct Attr {
    oid: String,
    /// each value as its whole element
    values: Vec<Vec<u8>>,
}

fn attrs(b: &[u8], r: &Range<usize>) -> Vec<Attr> {
    children(b, r)
        .into_iter()
        .filter_map(|a| {
            let k = children(b, &a.2);
            let o = k.first().filter(|x| x.0 == 6)?;
            let set = k.get(1).filter(|x| x.0 == 0x31)?;
            Some(Attr { oid: oid(&b[o.2.clone()]), values: children(b, &set.2).iter().map(|v| b[whole(v)].to_vec()).collect() })
        })
        .collect()
}

fn attr<'a>(list: &'a [Attr], oid: &str) -> Option<&'a [u8]> {
    list.iter().find(|a| a.oid == oid).and_then(|a| a.values.first()).map(Vec::as_slice)
}

/// The content of a single-element value (an OCTET STRING, a time …): (tag, content).
fn value(v: &[u8]) -> Option<(u8, &[u8])> {
    let (tag, _, r) = tlv(v, 0)?;
    Some((tag, &v[r]))
}

enum Sid {
    IssuerSerial(Vec<u8>, Vec<u8>),
    Ski(Vec<u8>),
}

struct SignerRaw {
    sid: Sid,
    digest_oid: String,
    /// the authenticated attributes re-tagged as a SET (what is signed) and parsed
    auth: Option<(Vec<u8>, Vec<Attr>)>,
    sig_oid: String,
    signature: Vec<u8>,
    unauth: Vec<Attr>,
}

fn signer_info(b: &[u8], body: &Range<usize>) -> Option<SignerRaw> {
    let k = children(b, body);
    let sid = match k.get(1)? {
        (0x30, _, r) => {
            let p = children(b, r);
            let (n, s) = (p.first()?, p.get(1).filter(|s| s.0 == 2)?);
            Sid::IssuerSerial(b[whole(n)].to_vec(), b[s.2.clone()].to_vec())
        }
        (0x80, _, r) => Sid::Ski(b[r.clone()].to_vec()),
        _ => return None,
    };
    let digest_oid = first_oid(b, k.get(2)?)?;
    let mut i = 3;
    let mut auth = None;
    if let Some(a) = k.get(3).filter(|a| a.0 == 0xA0) {
        let mut set = b[whole(a)].to_vec();
        set[0] = 0x31;
        auth = Some((set, attrs(b, &a.2)));
        i = 4;
    }
    let sig_oid = first_oid(b, k.get(i)?)?;
    let signature = b[k.get(i + 1).filter(|s| s.0 == 4)?.2.clone()].to_vec();
    let unauth = k.get(i + 2).filter(|u| u.0 == 0xA1).map(|u| attrs(b, &u.2)).unwrap_or_default();
    Some(SignerRaw { sid, digest_oid, auth, sig_oid, signature, unauth })
}

struct SignedData {
    certs: Vec<Cert>,
    crls: Vec<Crl>,
    content_type: String,
    /// the content inside encapContentInfo's [0] (whole element)
    content: Option<Vec<u8>>,
    signers: Vec<SignerRaw>,
}

/// A ContentInfo holding SignedData.
fn signed_data(b: &[u8]) -> Option<SignedData> {
    let (0x30, _, info) = tlv(b, 0)? else { return None };
    let info = children(b, &info);
    if info.first().filter(|o| o.0 == 6).map(|o| oid(&b[o.2.clone()])).as_deref() != Some("1.2.840.113549.1.7.2") {
        return None;
    }
    let explicit = info.get(1).filter(|e| e.0 == 0xA0)?;
    let (0x30, _, sd) = tlv(&b[..explicit.2.end], explicit.2.start)? else { return None };
    let k = children(b, &sd);
    let encap = k.get(2).filter(|e| e.0 == 0x30)?;
    let ek = children(b, &encap.2);
    let content_type = ek.first().filter(|o| o.0 == 6).map(|o| oid(&b[o.2.clone()]))?;
    let content = ek.get(1).filter(|c| c.0 == 0xA0).and_then(|c| children(b, &c.2).into_iter().next()).map(|c| b[whole(&c)].to_vec());
    let mut certs = Vec::new();
    let mut crls = Vec::new();
    let mut signers = Vec::new();
    for e in k.iter().skip(3) {
        match e.0 {
            0xA0 => {
                for c in children(b, &e.2) {
                    if c.0 == 0x30 && certs.len() < 256 {
                        if let Some(cert) = parse_cert(&b[whole(&c)]) {
                            certs.push(cert);
                        }
                    }
                }
            }
            0xA1 => {
                for c in children(b, &e.2).into_iter().take(64) {
                    if let Some(crl) = (c.0 == 0x30).then(|| parse_crl(&b[whole(&c)])).flatten() {
                        crls.push(crl);
                    }
                }
            }
            0x31 => {
                for s in children(b, &e.2).into_iter().take(16) {
                    if let Some(si) = signer_info(b, &s.2) {
                        signers.push(si);
                    }
                }
            }
            _ => {}
        }
    }
    Some(SignedData { certs, crls, content_type, content, signers })
}

fn find_cert(pool: &[Cert], sid: &Sid) -> Option<usize> {
    pool.iter().position(|c| match sid {
        Sid::IssuerSerial(n, s) => c.issuer_der == *n && strip_zeros(&c.serial_raw) == strip_zeros(s),
        Sid::Ski(k) => c.ski.as_deref() == Some(k.as_slice()),
    })
}

/// What a SignerInfo's signature covers: the SET of authenticated attributes, or the content itself.
fn check_signer(pool: &[Cert], s: &SignerRaw, content_hash: &[u8]) -> (Option<usize>, Option<bool>, Option<String>) {
    let alg = hash_of_oid(&s.digest_oid);
    let Some(cert) = find_cert(pool, &s.sid) else { return (None, None, Some("signer certificate not present".into())) };
    let Some(alg) = alg else { return (Some(cert), None, Some(format!("unsupported digest {}", s.digest_oid))) };
    let hashed = match &s.auth {
        Some((set, _)) => digest(alg, &[set]).unwrap_or_default(),
        None => content_hash.to_vec(),
    };
    match verify_signature(&pool[cert].key, alg, &hashed, &s.signature) {
        Ok(ok) => (Some(cert), Some(ok), None),
        Err(e) => (Some(cert), None, Some(e)),
    }
}

/// A timestamp: a PKCS#9 countersignature or an RFC 3161 timestamp token.
#[derive(Clone, Debug)]
pub struct Countersig {
    /// "pkcs9" or "rfc3161"
    pub kind: &'static str,
    pub digest_alg: String,
    /// the digest of the signer's encrypted digest it holds (messageDigest / messageImprint)
    pub digest: Vec<u8>,
    pub digest_ok: bool,
    /// RFC 3161: the token's messageDigest matches its TSTInfo (true for PKCS#9)
    pub content_ok: bool,
    pub signature_ok: Option<bool>,
    pub sign_time: Option<i64>,
    pub signer: Option<Cert>,
    pub chain: Chain,
    pub error: Option<String>,
}

impl Countersig {
    pub fn verified(&self) -> bool {
        self.digest_ok && self.content_ok && self.signature_ok == Some(true) && self.chain.ok()
    }
}

fn countersig_pkcs9(pool: &[Cert], crls: &[Crl], v: &[u8], signed: &[u8]) -> Option<Countersig> {
    let (0x30, _, r) = tlv(v, 0)? else { return None };
    let s = signer_info(v, &r)?;
    let alg = hash_of_oid(&s.digest_oid).map(str::to_string).unwrap_or_else(|| s.digest_oid.clone());
    let auth = s.auth.as_ref().map(|a| a.1.as_slice()).unwrap_or(&[]);
    let md = attr(auth, "1.2.840.113549.1.9.4").and_then(value).filter(|v| v.0 == 4).map(|v| v.1.to_vec()).unwrap_or_default();
    let expected = digest(&alg, &[signed]).unwrap_or_default();
    let sign_time = attr(auth, "1.2.840.113549.1.9.5").and_then(value).and_then(|(t, b)| time(t, b));
    let (cert, sig_ok, error) = check_signer(pool, &s, &expected);
    Some(Countersig {
        kind: "pkcs9",
        digest_alg: alg,
        digest_ok: !md.is_empty() && md == expected,
        digest: md,
        content_ok: true,
        signature_ok: sig_ok,
        sign_time,
        signer: cert.map(|c| pool[c].clone()),
        chain: cert.map(|c| build_chain(pool, crls, c, sign_time, EKU_TIME_STAMPING)).unwrap_or_default(),
        error,
    })
}

fn countersig_rfc3161(outer: &[Cert], outer_crls: &[Crl], v: &[u8], signed: &[u8]) -> Option<Countersig> {
    let sd = signed_data(v)?;
    let mut pool = sd.certs.clone();
    pool.extend(outer.iter().cloned());
    let mut crls = sd.crls.clone();
    crls.extend(outer_crls.iter().cloned());
    let s = sd.signers.first()?;
    // eContent: OCTET STRING { TSTInfo }
    let tst = sd.content.as_deref().and_then(value).filter(|c| c.0 == 4).map(|c| c.1.to_vec()).unwrap_or_default();
    let (mut imprint_alg, mut imprint, mut gen_time) = (String::new(), Vec::new(), None);
    if let Some((0x30, _, r)) = tlv(&tst, 0) {
        let k = children(&tst, &r);
        if let Some(mi) = k.get(2).filter(|m| m.0 == 0x30) {
            let m = children(&tst, &mi.2);
            if let (Some(a), Some(d)) = (m.first(), m.get(1).filter(|d| d.0 == 4)) {
                let o = first_oid(&tst, a).unwrap_or_default();
                imprint_alg = hash_of_oid(&o).map(str::to_string).unwrap_or(o);
                imprint = tst[d.2.clone()].to_vec();
            }
        }
        gen_time = k.iter().find(|e| e.0 == 0x18).and_then(|e| time(0x18, &tst[e.2.clone()]));
    }
    let token_alg = hash_of_oid(&s.digest_oid).unwrap_or("");
    let tst_hash = digest(token_alg, &[&tst]).unwrap_or_default();
    let auth = s.auth.as_ref().map(|a| a.1.as_slice()).unwrap_or(&[]);
    let md = attr(auth, "1.2.840.113549.1.9.4").and_then(value).filter(|v| v.0 == 4).map(|v| v.1.to_vec());
    let content_ok = sd.content_type == "1.2.840.113549.1.9.16.1.4" && !tst.is_empty() && md.as_ref().map_or(s.auth.is_none(), |m| *m == tst_hash);
    let expected = digest(&imprint_alg, &[signed]).unwrap_or_default();
    let (cert, sig_ok, error) = check_signer(&pool, s, &tst_hash);
    Some(Countersig {
        kind: "rfc3161",
        digest_ok: !imprint.is_empty() && imprint == expected,
        digest_alg: imprint_alg,
        digest: imprint,
        content_ok,
        signature_ok: sig_ok,
        sign_time: gen_time,
        signer: cert.map(|c| pool[c].clone()),
        chain: cert.map(|c| build_chain(&pool, &crls, c, gen_time, EKU_TIME_STAMPING)).unwrap_or_default(),
        error,
    })
}

/// The signer of an Authenticode signature.
#[derive(Clone, Debug)]
pub struct Signer {
    pub cert: Option<Cert>,
    pub digest_alg: String,
    /// the messageDigest authenticated attribute
    pub message_digest: Vec<u8>,
    pub message_digest_ok: bool,
    pub signature_alg: String,
    pub signature_ok: Option<bool>,
    /// SpcSpOpusInfo: program name and more-information URL
    pub program_name: Option<String>,
    pub more_info: Option<String>,
    /// the signingTime authenticated attribute (rare outside countersignatures)
    pub signing_time: Option<i64>,
    pub chain: Chain,
    pub error: Option<String>,
}

/// One Authenticode signature (the outer one or a nested one).
#[derive(Clone, Debug)]
pub struct Signature {
    /// 0: in the certificate table; 1…: nested inside the previous one's unsigned attributes
    pub depth: usize,
    pub certs: Vec<Cert>,
    pub content_type: String,
    /// the image digest the signature holds (SpcIndirectDataContent) and its algorithm
    pub digest_alg: String,
    pub digest: Vec<u8>,
    /// the image digest of the file, and how it was hashed ("contiguous" or "sections")
    pub file_digest: Vec<u8>,
    pub digest_method: &'static str,
    pub digest_ok: bool,
    /// SpcPeImagePageHashes (v1 SHA-1 / v2 SHA-256) in SpcPeImageData, checked page by page
    pub page_hashes: Option<PageHashes>,
    pub signer: Option<Signer>,
    pub countersigs: Vec<Countersig>,
    /// the time the validity periods were checked against and where it came from ("timestamp", "signingTime", "now")
    pub time: Option<(i64, &'static str)>,
    pub errors: Vec<String>,
}

/// Page hashes: a table of (file offset u32 LE, hash) for the header page and every 4 KiB page of each section's
/// raw data (zero-padded), ended by the end offset of the last section with a zero hash — as signtool /ph writes it.
#[derive(Clone, Debug)]
pub struct PageHashes {
    /// "sha1" (SpcPeImagePageHashesV1, 1.3.6.1.4.1.311.2.3.1) or "sha256" (V2, 1.3.6.1.4.1.311.2.3.2)
    pub alg: &'static str,
    table: Vec<u8>,
    /// the pages in the signature's table (without the end entry)
    pub pages: usize,
    pub ok: Option<bool>,
    /// the first page that does not match: (index in the table, file offset)
    pub mismatch: Option<(usize, u64)>,
}

/// SEQUENCE { OID page hashes v1 / v2, SET { OCTET STRING table } } anywhere inside SpcPeImageData, also inside
/// OCTET STRINGs (SpcSerializedObject's serializedData).
fn find_page_hashes(b: &[u8], depth: usize) -> Option<(&'static str, Vec<u8>)> {
    if depth > 8 {
        return None;
    }
    for e in children(b, &(0..b.len())) {
        let body = &b[e.2.clone()];
        if e.0 == 0x30 {
            let k = children(b, &e.2);
            if let (Some(o), Some(set)) = (k.first().filter(|o| o.0 == 6), k.get(1).filter(|s| s.0 == 0x31)) {
                let alg = match oid(&b[o.2.clone()]).as_str() {
                    "1.3.6.1.4.1.311.2.3.1" => Some("sha1"),
                    "1.3.6.1.4.1.311.2.3.2" => Some("sha256"),
                    _ => None,
                };
                if let Some(alg) = alg {
                    let table = children(b, &set.2).into_iter().find(|x| x.0 == 4).map(|x| b[x.2].to_vec()).unwrap_or_default();
                    return Some((alg, table));
                }
            }
        }
        if e.0 & 0x20 != 0 || e.0 == 4 {
            if let Some(found) = find_page_hashes(body, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

impl Signature {
    /// The image digest, the content digest and the signer's signature match and no certificate signature of its
    /// chain failed (YARA's `verified`; trust is not part of it).
    pub fn verified(&self) -> bool {
        self.digest_ok
            && self.page_hashes.as_ref().is_none_or(|p| p.ok != Some(false))
            && self.signer.as_ref().is_some_and(|s| s.message_digest_ok && s.signature_ok == Some(true) && s.chain.ok())
    }
    pub fn signer_cert(&self) -> Option<&Cert> {
        self.signer.as_ref().and_then(|s| s.cert.as_ref())
    }
}

/// The signatures of one PKCS#7 blob: the signature itself, then the nested ones (up to depth 4). The image
/// digest is not compared here (`file_digest` empty).
pub fn parse_pkcs7(blob: &[u8], depth: usize, now: Option<i64>, out: &mut Vec<Signature>) {
    if out.len() >= 64 {
        return;
    }
    let Some(sd) = signed_data(blob) else {
        if depth == 0 {
            out.push(Signature::broken("not a PKCS#7 SignedData"));
        }
        return;
    };
    let mut sig = Signature {
        depth,
        certs: sd.certs.clone(),
        content_type: sd.content_type.clone(),
        digest_alg: String::new(),
        digest: Vec::new(),
        file_digest: Vec::new(),
        digest_method: "",
        page_hashes: None,
        digest_ok: false,
        signer: None,
        countersigs: Vec::new(),
        time: None,
        errors: Vec::new(),
    };
    if sd.content_type != "1.3.6.1.4.1.311.2.1.4" {
        sig.errors.push(format!("content is not SpcIndirectDataContent ({})", sd.content_type));
    }
    // SpcIndirectDataContent { data, messageDigest DigestInfo { alg, digest } }; the content digest covers its value
    let mut content_value: &[u8] = &[];
    if let Some(c) = sd.content.as_deref() {
        if let Some((0x30, _, r)) = tlv(c, 0) {
            content_value = &c[r.clone()];
            // data: SpcAttributeTypeAndOptionalValue { SPC_PE_IMAGE_DATA, SpcPeImageData { flags, [0] SpcLink } }
            if let Some(data) = children(c, &r).first() {
                sig.page_hashes = find_page_hashes(&c[data.2.clone()], 0).map(|(alg, table)| PageHashes { alg, table, pages: 0, ok: None, mismatch: None });
            }
            if let Some(di) = children(c, &r).get(1).filter(|d| d.0 == 0x30) {
                let k = children(c, &di.2);
                if let (Some(a), Some(d)) = (k.first(), k.get(1).filter(|d| d.0 == 4)) {
                    let o = first_oid(c, a).unwrap_or_default();
                    sig.digest_alg = hash_of_oid(&o).map(str::to_string).unwrap_or(o);
                    sig.digest = c[d.2.clone()].to_vec();
                }
            }
        }
    }
    if sig.digest.is_empty() {
        sig.errors.push("no image digest (SpcIndirectDataContent)".into());
    }
    let nested: Vec<Vec<u8>>;
    match sd.signers.first() {
        None => {
            sig.errors.push("no SignerInfo".into());
            nested = Vec::new();
        }
        Some(s) => {
            let alg = hash_of_oid(&s.digest_oid).map(str::to_string).unwrap_or_else(|| s.digest_oid.clone());
            let content_hash = digest(&alg, &[content_value]).unwrap_or_default();
            let auth = s.auth.as_ref().map(|a| a.1.as_slice()).unwrap_or(&[]);
            let md = attr(auth, "1.2.840.113549.1.9.4").and_then(value).filter(|v| v.0 == 4).map(|v| v.1.to_vec());
            let message_digest_ok = match &md {
                Some(m) => !content_hash.is_empty() && *m == content_hash,
                None => s.auth.is_none() && !content_hash.is_empty(),
            };
            if s.auth.is_some() && attr(auth, "1.2.840.113549.1.9.3").and_then(value).map(|(_, o)| oid(o)) != Some(sd.content_type.clone()) {
                sig.errors.push("contentType attribute does not match".into());
            }
            // SpcSpOpusInfo { [0] programName SpcString, [1] moreInfo SpcLink }
            let (mut program_name, mut more_info) = (None, None);
            if let Some(op) = attr(auth, "1.3.6.1.4.1.311.2.1.12") {
                if let Some((0x30, _, r)) = tlv(op, 0) {
                    for e in children(op, &r) {
                        let inner = children(op, &e.2).into_iter().next();
                        match (e.0, inner) {
                            (0xA0, Some(i)) => program_name = Some(text(i.0, &op[i.2])),
                            (0xA1, Some(i)) if i.0 == 0x80 => more_info = Some(String::from_utf8_lossy(&op[i.2]).into_owned()),
                            _ => {}
                        }
                    }
                }
            }
            let signing_time = attr(auth, "1.2.840.113549.1.9.5").and_then(value).and_then(|(t, b)| time(t, b));
            for a in &s.unauth {
                for v in a.values.iter().take(16) {
                    let cs = match a.oid.as_str() {
                        "1.2.840.113549.1.9.6" => countersig_pkcs9(&sd.certs, &sd.crls, v, &s.signature),
                        "1.3.6.1.4.1.311.3.3.1" => countersig_rfc3161(&sd.certs, &sd.crls, v, &s.signature),
                        _ => None,
                    };
                    sig.countersigs.extend(cs);
                }
            }
            sig.time = sig
                .countersigs
                .iter()
                .find(|c| c.verified())
                .or(sig.countersigs.first())
                .and_then(|c| c.sign_time)
                .map(|t| (t, "timestamp"))
                .or(signing_time.map(|t| (t, "signingTime")))
                .or(now.map(|t| (t, "now")));
            let (cert, signature_ok, error) = check_signer(&sd.certs, s, &content_hash);
            sig.signer = Some(Signer {
                cert: cert.map(|c| sd.certs[c].clone()),
                digest_alg: alg,
                message_digest: md.unwrap_or_default(),
                message_digest_ok,
                signature_alg: algorithm_name(&s.sig_oid),
                signature_ok,
                program_name,
                more_info,
                signing_time,
                chain: cert.map(|c| build_chain(&sd.certs, &sd.crls, c, sig.time.map(|t| t.0), EKU_CODE_SIGNING)).unwrap_or_default(),
                error,
            });
            nested = s.unauth.iter().filter(|a| a.oid == "1.3.6.1.4.1.311.2.4.1").flat_map(|a| a.values.clone()).collect();
        }
    }
    out.push(sig);
    if depth < 4 {
        for n in nested.iter().take(8) {
            parse_pkcs7(n, depth + 1, now, out);
        }
    }
}

impl Signature {
    fn broken(error: &str) -> Signature {
        Signature {
            depth: 0,
            certs: Vec::new(),
            content_type: String::new(),
            digest_alg: String::new(),
            digest: Vec::new(),
            file_digest: Vec::new(),
            digest_method: "",
        page_hashes: None,
            digest_ok: false,
            signer: None,
            countersigs: Vec::new(),
            time: None,
            errors: vec![error.to_string()],
        }
    }
}

// ───────── the PE image digest

/// Where the image digest skips and what it hashes.
pub struct Layout {
    checksum_at: u64,
    secdir_at: u64,
    /// the certificate table (file offset, size) from the directory entry, clamped to the file
    pub cert_table: Option<(u64, u64)>,
    headers: u64,
    /// sections (raw offset, raw size) with raw data
    sections: Vec<(u64, u64)>,
    /// SizeOfHeaders and every section's (raw offset, raw size) in header order, as the page hashes use them
    headers_raw: u64,
    sections_raw: Vec<(u64, u64)>,
    len: u64,
}

fn rd(src: &dyn Bytes, off: u64, n: usize) -> Option<Vec<u8>> {
    if off.checked_add(n as u64)? > src.len() {
        return None;
    }
    let mut b = vec![0u8; n];
    src.read(off, &mut b).ok()?;
    Some(b)
}

/// The PE layout (None: not a PE file, or no room for the checksum and certificate table entry).
pub fn layout(src: &dyn Bytes) -> Option<Layout> {
    if rd(src, 0, 2)? != b"MZ" {
        return None;
    }
    let pe = u32::from_le_bytes(rd(src, 0x3C, 4)?.try_into().ok()?) as u64;
    if rd(src, pe, 4)? != b"PE\0\0" {
        return None;
    }
    let head = rd(src, pe + 4, 20)?;
    let nsec = u16::from_le_bytes([head[2], head[3]]) as u64;
    let opt_size = u16::from_le_bytes([head[16], head[17]]) as u64;
    let opt = pe + 24;
    let magic = u16::from_le_bytes(rd(src, opt, 2)?.try_into().ok()?);
    let (nrva_at, dirs_at) = if magic == 0x20B { (108, 112) } else { (92, 96) };
    if opt_size < dirs_at + 5 * 8 {
        return None;
    }
    let nrva = u32::from_le_bytes(rd(src, opt + nrva_at, 4)?.try_into().ok()?);
    let secdir_at = opt + dirs_at + 4 * 8;
    let dir = rd(src, secdir_at, 8)?;
    let (off, size) = (u32::from_le_bytes(dir[0..4].try_into().ok()?) as u64, u32::from_le_bytes(dir[4..8].try_into().ok()?) as u64);
    let len = src.len();
    let cert_table = (nrva > 4 && off != 0 && size != 0 && off < len && off >= secdir_at + 8).then(|| (off, size.min(len - off)));
    let headers = u32::from_le_bytes(rd(src, opt + 60, 4)?.try_into().ok()?) as u64;
    let mut sections = Vec::new();
    let mut sections_raw = Vec::new();
    for s in 0..nsec.min(96) {
        let Some(b) = rd(src, opt + opt_size + 40 * s, 40) else { break };
        let (size, at) = (u32::from_le_bytes(b[16..20].try_into().ok()?) as u64, u32::from_le_bytes(b[20..24].try_into().ok()?) as u64);
        sections_raw.push((at, size));
        if size > 0 && at < len {
            sections.push((at, size.min(len - at)));
        }
    }
    sections.sort();
    Some(Layout { checksum_at: opt + 64, secdir_at, cert_table, headers: headers.clamp(secdir_at + 8, len), sections, headers_raw: headers, sections_raw, len })
}

impl Layout {
    /// The contiguous form: everything but the checksum, the directory entry and the certificate table.
    fn contiguous(&self) -> Vec<Range<u64>> {
        let (co, cs) = self.cert_table.unwrap_or((self.len, 0));
        let mut r = vec![0..self.checksum_at, self.checksum_at + 4..self.secdir_at, self.secdir_at + 8..co];
        if co + cs < self.len {
            r.push(co + cs..self.len);
        }
        r
    }
    /// Microsoft's form: headers, the sections by file offset, then the data after the last one (without the
    /// certificate table).
    fn by_sections(&self) -> Vec<Range<u64>> {
        let (co, cs) = self.cert_table.unwrap_or((self.len, 0));
        let mut r = vec![0..self.checksum_at, self.checksum_at + 4..self.secdir_at, self.secdir_at + 8..self.headers.min(co.max(self.secdir_at + 8))];
        let mut end = self.headers;
        for &(at, size) in &self.sections {
            let e = (at + size).min(co.max(at));
            if e > at {
                r.push(at..e);
                end = end.max(e);
            }
        }
        if end < co {
            r.push(end..co);
        }
        if co + cs < self.len {
            r.push(co + cs..self.len);
        }
        r
    }
}

const PAGE: u64 = 4096;

/// The page hash table of the file: (file offset, hash) per page, then (end of the last section, zeros). None: a
/// page lies outside the file.
pub fn page_table(src: &dyn Bytes, lay: &Layout, alg: &str) -> Option<Vec<(u64, Vec<u8>)>> {
    let zeros = vec![0u8; PAGE as usize];
    let md_len = digest(alg, &[])?.len();
    let hdr = lay.headers_raw;
    if hdr < lay.secdir_at + 8 || hdr > lay.len {
        return None;
    }
    let mut buf = vec![0u8; PAGE as usize];
    let mut out = Vec::new();
    // the header page without the checksum and the certificate table entry, zero-padded to a page
    let mut h = Hasher::new(alg)?;
    for r in [0..lay.checksum_at, lay.checksum_at + 4..lay.secdir_at, lay.secdir_at + 8..hdr] {
        let mut at = r.start;
        while at < r.end {
            let n = ((r.end - at) as usize).min(buf.len());
            src.read(at, &mut buf[..n]).ok()?;
            h.update(&buf[..n]);
            at += n as u64;
        }
    }
    h.update(&zeros[..PAGE.saturating_sub(hdr) as usize]);
    out.push((0, h.finish()));
    let mut last = 0;
    for &(ro, rs) in &lay.sections_raw {
        if rs == 0 {
            continue;
        }
        if ro.checked_add(rs)? > lay.len || out.len() > 1 << 20 {
            return None;
        }
        let mut j = 0;
        while j < rs {
            let n = (rs - j).min(PAGE) as usize;
            src.read(ro + j, &mut buf[..n]).ok()?;
            let mut h = Hasher::new(alg)?;
            h.update(&buf[..n]);
            h.update(&zeros[..PAGE as usize - n]);
            out.push((ro + j, h.finish()));
            j += PAGE;
        }
        last = ro + rs;
    }
    out.push((last, vec![0; md_len]));
    Some(out)
}

/// Compares the signature's page hash table with the file's.
fn check_pages(src: &dyn Bytes, lay: &Layout, ph: &mut PageHashes) {
    let Some(md_len) = digest(ph.alg, &[]).map(|d| d.len()) else { return };
    let entries: Vec<(u64, &[u8])> = ph.table.chunks(4 + md_len).map(|c| (c.get(..4).map_or(u64::MAX, |o| u32::from_le_bytes(o.try_into().unwrap()) as u64), c.get(4..).unwrap_or(&[]))).collect();
    ph.pages = entries.len().saturating_sub(1);
    let mine = page_table(src, lay, ph.alg).unwrap_or_default();
    let first_bad = (0..entries.len().max(mine.len())).find(|&i| match (entries.get(i), mine.get(i)) {
        (Some(e), Some(m)) => e.0 != m.0 || e.1 != m.1.as_slice(),
        _ => true,
    });
    ph.ok = Some(first_bad.is_none() && !entries.is_empty());
    ph.mismatch = first_bad.map(|i| (i, entries.get(i).map(|e| e.0).or(mine.get(i).map(|m| m.0)).unwrap_or(0)));
    if entries.is_empty() {
        ph.mismatch = Some((0, 0));
    }
}

fn hash_ranges(src: &dyn Bytes, alg: &str, ranges: &[Range<u64>]) -> Option<Vec<u8>> {
    let mut h = Hasher::new(alg)?;
    let mut buf = vec![0u8; 1 << 20];
    for r in ranges {
        let mut at = r.start;
        while at < r.end {
            let n = ((r.end - at) as usize).min(buf.len());
            src.read(at, &mut buf[..n]).ok()?;
            h.update(&buf[..n]);
            at += n as u64;
        }
    }
    Some(h.finish())
}

/// The Authenticode image digest of a PE file in its contiguous form (None: not a PE file or unknown algorithm).
pub fn image_digest(src: &dyn Bytes, alg: &str) -> Option<Vec<u8>> {
    hash_ranges(src, alg, &layout(src)?.contiguous())
}

/// Every signature of a PE file with its image digest compared (None: not a PE file).
pub fn verify(src: &dyn Bytes, now: Option<i64>) -> Option<(Layout, Vec<Signature>)> {
    let lay = layout(src)?;
    let mut sigs = Vec::new();
    if let Some((off, size)) = lay.cert_table {
        let end = off + size;
        let mut pos = off;
        for _ in 0..1024 {
            if pos + 8 > end {
                break;
            }
            let Some(h) = rd(src, pos, 8) else { break };
            let length = u32::from_le_bytes(h[0..4].try_into().unwrap()) as u64;
            let kind = u16::from_le_bytes([h[6], h[7]]);
            if length < 8 {
                break;
            }
            if kind == 2 && length <= 1 << 20 {
                if let Some(blob) = rd(src, pos + 8, (length - 8).min(end - pos - 8) as usize) {
                    parse_pkcs7(&blob, 0, now, &mut sigs);
                }
            }
            pos += (length + 7) & !7;
        }
    }
    let mut cache: HashMap<String, (Vec<u8>, Option<Vec<u8>>)> = HashMap::new();
    for s in &mut sigs {
        if let Some(ph) = s.page_hashes.as_mut() {
            check_pages(src, &lay, ph);
        }
        if s.digest.is_empty() {
            continue;
        }
        let entry = cache.entry(s.digest_alg.clone()).or_insert_with(|| (hash_ranges(src, &s.digest_alg, &lay.contiguous()).unwrap_or_default(), None));
        if !entry.0.is_empty() && entry.0 == s.digest {
            s.file_digest = entry.0.clone();
            s.digest_method = "contiguous";
            s.digest_ok = true;
            continue;
        }
        if entry.1.is_none() {
            entry.1 = Some(hash_ranges(src, &s.digest_alg, &lay.by_sections()).unwrap_or_default());
        }
        let by = entry.1.clone().unwrap_or_default();
        if !by.is_empty() && by == s.digest {
            s.file_digest = by;
            s.digest_method = "sections";
            s.digest_ok = true;
        } else {
            s.file_digest = entry.0.clone();
            s.digest_method = "contiguous";
            if s.file_digest.is_empty() {
                s.errors.push(format!("unsupported digest {}", s.digest_alg));
            }
        }
    }
    Some((lay, sigs))
}

// ───────── the engine method

fn cert_json(c: &Cert) -> Value {
    json!({
        "subject": c.subject, "issuer": c.issuer, "serial": c.serial, "version": c.version,
        "notBefore": c.not_before, "notAfter": c.not_after, "algorithm": c.algorithm, "keyAlgorithm": c.key_algorithm,
        "keyBits": c.key_bits(), "thumbprint": c.thumbprint(),
    })
}

fn chain_json(ch: &Chain) -> Value {
    Value::Array(
        ch.links
            .iter()
            .map(|l| {
                let mut v = cert_json(&l.cert);
                v["signatureOk"] = json!(l.signature_ok);
                v["selfSigned"] = json!(l.self_signed);
                v["timeValid"] = json!(l.time_valid);
                v["error"] = json!(l.error);
                v["eku"] = json!(l.cert.eku.as_ref().map(|list| list.iter().map(|o| eku_name(o)).collect::<Vec<_>>()));
                v["ekuOk"] = json!(l.eku_ok);
                v["ca"] = json!(l.cert.basic.map(|b| b.0));
                v["pathLen"] = json!(l.cert.basic.and_then(|b| b.1));
                v["keyCertSign"] = json!(l.cert.key_usage.map(|k| k & (1 << 5) != 0));
                v["caOk"] = json!(l.ca_ok);
                v["revocation"] = json!(l.revocation.code());
                v["revocationDate"] = json!(l.revocation.date());
                v
            })
            .collect(),
    )
}

/// `authenticode`: { pe, signed, verified, certTable: {offset, size} | null, signers: [...] } — see the module docs.
/// args: `now` (seconds since 1970) for the validity check when there is no timestamp.
pub fn report(src: &dyn Bytes, args: &Value) -> Result<Value, String> {
    let now = args.get("now").and_then(Value::as_i64);
    let Some((lay, sigs)) = verify(src, now) else { return Ok(json!({ "pe": false, "signed": false, "verified": false, "signers": [] })) };
    let signers: Vec<Value> = sigs
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let sg = s.signer.as_ref();
            let chain = sg.map(|x| &x.chain);
            let timestamps: Vec<Value> = s.countersigs.iter().map(|c| json!({
                    "kind": c.kind, "time": c.sign_time, "digestAlg": c.digest_alg, "digest": hex(&c.digest), "digestOk": c.digest_ok,
                    "contentOk": c.content_ok, "signatureOk": c.signature_ok, "verified": c.verified(),
                    "subject": c.signer.as_ref().map(|x| x.subject.clone()), "issuer": c.signer.as_ref().map(|x| x.issuer.clone()),
                    "chain": chain_json(&c.chain), "chainEnd": c.chain.end().map(|x| x.subject.clone()), "selfSigned": c.chain.self_signed(),
                    "ekuOk": c.chain.eku_ok(), "caOk": c.chain.ca_ok(), "revoked": c.chain.revoked(),
                    "error": c.error,
                })).collect();
            let mut errors = s.errors.clone();
            if let Some(e) = sg.and_then(|x| x.error.clone()) {
                errors.push(e);
            }
            json!({
                "index": i, "nested": s.depth > 0, "depth": s.depth, "verified": s.verified(),
                "digestAlg": s.digest_alg, "digest": hex(&s.digest), "fileDigest": hex(&s.file_digest), "digestOk": s.digest_ok,
                "digestMethod": s.digest_method,
                "subject": s.signer_cert().map(|c| c.subject.clone()), "issuer": s.signer_cert().map(|c| c.issuer.clone()),
                "serial": s.signer_cert().map(|c| c.serial.clone()), "thumbprint": s.signer_cert().map(Cert::thumbprint),
                "programName": sg.and_then(|x| x.program_name.clone()), "moreInfo": sg.and_then(|x| x.more_info.clone()),
                "signerDigestAlg": sg.map(|x| x.digest_alg.clone()), "messageDigest": sg.map(|x| hex(&x.message_digest)),
                "messageDigestOk": sg.is_some_and(|x| x.message_digest_ok),
                "signatureAlg": sg.map(|x| x.signature_alg.clone()), "signatureOk": sg.and_then(|x| x.signature_ok),
                "signingTime": sg.and_then(|x| x.signing_time),
                "time": s.time.map(|t| t.0), "timeSource": s.time.map(|t| t.1),
                "timeValid": chain.and_then(Chain::time_valid),
                "chain": chain.map_or(json!([]), chain_json), "chainOk": chain.is_some_and(Chain::ok),
                "chainEnd": chain.and_then(Chain::end).map(|c| c.subject.clone()), "selfSigned": chain.is_some_and(Chain::self_signed),
                "certificates": s.certs.len(),
                "ekuOk": chain.and_then(Chain::eku_ok), "caOk": chain.and_then(Chain::ca_ok), "revoked": chain.is_some_and(Chain::revoked),
                "revocation": chain.and_then(|c| c.links.first()).map(|l| l.revocation.code()),
                "pageHashes": s.page_hashes.as_ref().map(|p| json!({
                    "alg": p.alg, "pages": p.pages, "ok": p.ok,
                    "mismatchPage": p.mismatch.map(|m| m.0), "mismatchOffset": p.mismatch.map(|m| m.1),
                })),
                "timestamps": timestamps,
                "errors": errors,
            })
        })
        .collect();
    Ok(json!({
        "pe": true,
        "signed": !sigs.is_empty(),
        "verified": !sigs.is_empty() && sigs.iter().all(Signature::verified),
        "certTable": lay.cert_table.map(|(o, s)| json!({ "offset": o, "size": s })),
        "signers": signers,
    }))
}

#[cfg(test)]
#[path = "authenticode_tests.rs"]
mod tests;
