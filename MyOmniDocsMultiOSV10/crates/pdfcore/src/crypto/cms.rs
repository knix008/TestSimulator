//! CMS SignedData: detached signatures over PDF byte ranges.

use super::der;
use super::x509::{cert_info, parse_cert, sign_sha256, CertInfo};
use super::revocation::Embedded;
use super::{oids, sha256, spki_key, verify_any, Hash, Identity};
use serde::Serialize;

const ATTR_CONTENT_TYPE: &str = "1.2.840.113549.1.9.3";
const ATTR_MESSAGE_DIGEST: &str = "1.2.840.113549.1.9.4";
const ATTR_SIGNING_TIME: &str = "1.2.840.113549.1.9.5";
const ATTR_SIGNING_CERT_V2: &str = "1.2.840.113549.1.9.16.2.47";
/// Unsigned attribute: an RFC 3161 time-stamp token over the signature value.
pub const ATTR_TIMESTAMP: &str = "1.2.840.113549.1.9.16.2.14";
/// Signed attribute: revocation data put into the signature when it was made.
const ATTR_REVOCATION_ARCHIVAL: &str = "1.2.840.113583.1.1.8";
/// Unsigned attribute: the same, added later (CAdES).
const ATTR_REVOCATION_VALUES: &str = "1.2.840.113549.1.9.16.2.24";
/// Content type of a time-stamp token's content.
pub const CT_TSTINFO: &str = "1.2.840.113549.1.9.16.1.4";

/// Result of checking one CMS signature.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SigCheck {
    /// The signed content matches the message digest in the signature.
    pub digest_ok: bool,
    /// The signer's key verifies the signature.
    pub signature_ok: bool,
    pub signer: Option<CertInfo>,
    /// The other certificates: the signer's issuers first (nearest first), then the rest.
    pub chain: Vec<CertInfo>,
    /// ISO 8601 UTC from the signingTime attribute.
    pub signing_time: Option<String>,
    /// e.g. "SHA-256".
    pub digest_algorithm: String,
    pub error: Option<String>,
    /// All certificates carried in the signature (DER), the signer's first when found.
    #[serde(skip)]
    pub certs: Vec<Vec<u8>>,
    /// The signer's certificate (DER).
    #[serde(skip)]
    pub signer_der: Option<Vec<u8>>,
    /// The signature value (what a time stamp covers).
    #[serde(skip)]
    pub signature_value: Vec<u8>,
    /// A time-stamp token in the unsigned attributes.
    #[serde(skip)]
    pub timestamp_token: Option<Vec<u8>>,
    /// The encapsulated content (a time-stamp token's TSTInfo).
    #[serde(skip)]
    pub econtent: Option<Vec<u8>>,
    /// OCSP responses and revocation lists carried in the signature.
    #[serde(skip)]
    pub revocation: Embedded,
}

/// Time stamper: given the signature value, returns a time-stamp token (a CMS ContentInfo).
pub type Stamper<'a> = &'a dyn Fn(&[u8]) -> Result<Vec<u8>, String>;

fn attribute(oid: &str, value: &[u8]) -> Vec<u8> {
    der::seq(&[&der::oid(oid), &der::set_of(&[value])])
}

/// Detached CMS SignedData over content whose SHA-256 is `content_digest`.
#[cfg(test)]
pub fn cms_sign(content_digest: &[u8; 32], id: &Identity, signing_time_unix: Option<i64>) -> Result<Vec<u8>, String> {
    cms_build(content_digest, id, signing_time_unix, None, None)
}

/// CMS SignedData. With `econtent` (type, bytes) the content is carried inside (time-stamp tokens);
/// with `stamp` a time-stamp token over the signature value is added as an unsigned attribute.
pub fn cms_build(content_digest: &[u8; 32], id: &Identity, signing_time_unix: Option<i64>, econtent: Option<(&str, &[u8])>, stamp: Option<Stamper>) -> Result<Vec<u8>, String> {
    let cert = parse_cert(&id.cert)?;
    let sha256_alg = der::alg(oids::SHA256, Some(&der::null()));

    // signingCertificateV2: ESSCertIDv2 { certHash (SHA-256, the default), issuerSerial }.
    let issuer_serial =
        der::seq(&[&der::seq(&[&der::tlv(der::ctx(4), cert.issuer.raw)]), cert.serial.raw]);
    let ess_cert_id = der::seq(&[&der::octets(&sha256(&id.cert)), &issuer_serial]);
    let signing_cert = der::seq(&[&der::seq(&[&ess_cert_id])]);

    // The signing time attribute is left out when the time is carried elsewhere (the signature dictionary).
    let content_type = econtent.map_or(oids::DATA, |e| e.0);
    let mut attrs = vec![attribute(ATTR_CONTENT_TYPE, &der::oid(content_type))];
    if let Some(t) = signing_time_unix {
        attrs.push(attribute(ATTR_SIGNING_TIME, &der::time(t)));
    }
    attrs.push(attribute(ATTR_MESSAGE_DIGEST, &der::octets(content_digest)));
    attrs.push(attribute(ATTR_SIGNING_CERT_V2, &signing_cert));
    let attr_set = der::set_of(&attrs.iter().map(|v| v.as_slice()).collect::<Vec<_>>());
    let signature = sign_sha256(&id.key, &attr_set)?;
    let mut signed_attrs = attr_set;
    signed_attrs[0] = der::ctx(0);

    let unsigned = match stamp {
        Some(f) => {
            let token = f(&signature)?;
            der::tlv(der::ctx(1), &attribute(ATTR_TIMESTAMP, &token))
        }
        None => Vec::new(),
    };
    let signer_info = der::seq(&[
        &der::small_int(1),
        &der::seq(&[cert.issuer.raw, cert.serial.raw]),
        &sha256_alg,
        &signed_attrs,
        &der::alg(oids::RSA, Some(&der::null())),
        &der::octets(&signature),
        &unsigned,
    ]);
    let encap = match econtent {
        Some((oid, bytes)) => der::seq(&[&der::oid(oid), &der::tlv(der::ctx(0), &der::octets(bytes))]),
        None => der::seq(&[&der::oid(oids::DATA)]),
    };
    let mut certs: Vec<u8> = id.cert.clone();
    for c in &id.chain {
        certs.extend_from_slice(c);
    }
    let signed_data = der::seq(&[
        &der::small_int(if econtent.is_some() { 3 } else { 1 }),
        &der::set_of(&[&sha256_alg]),
        &encap,
        &der::tlv(der::ctx(0), &certs),
        &der::set_of(&[&signer_info]),
    ]);
    Ok(der::seq(&[&der::oid(oids::SIGNED_DATA), &der::tlv(der::ctx(0), &signed_data)]))
}

/// Checks a CMS SignedData against the signed parts (concatenated in order).
/// Accepts BER encodings and trailing zero padding.
pub fn cms_verify(cms: &[u8], signed_parts: &[&[u8]]) -> SigCheck {
    let mut out = SigCheck::default();
    if let Err(e) = verify_into(cms, signed_parts, false, &mut out) {
        out.signature_ok = false;
        out.error = Some(e);
    }
    out
}

/// Checks a CMS SignedData that carries its content (a time-stamp token).
pub fn cms_verify_enveloped(cms: &[u8]) -> SigCheck {
    let mut out = SigCheck::default();
    if let Err(e) = verify_into(cms, &[], true, &mut out) {
        out.signature_ok = false;
        out.error = Some(e);
    }
    out
}

fn hash_by_len(len: usize) -> Option<Hash> {
    Some(match len {
        20 => Hash::Sha1,
        28 => Hash::Sha224,
        32 => Hash::Sha256,
        48 => Hash::Sha384,
        64 => Hash::Sha512,
        _ => return None,
    })
}

fn verify_into(cms: &[u8], parts: &[&[u8]], enveloped: bool, out: &mut SigCheck) -> Result<(), String> {
    let ci = der::parse_one(cms)?.expect(der::SEQUENCE)?;
    let mut r = ci.reader();
    if r.expect(der::OID)?.oid()? != oids::SIGNED_DATA {
        return Err("not a CMS signed-data object".into());
    }
    let sd = r.expect(der::ctx(0))?.reader().expect(der::SEQUENCE)?;
    let mut sr = sd.reader();
    sr.expect(der::INTEGER)?;
    sr.expect(der::SET)?;
    let encap = sr.expect(der::SEQUENCE)?;
    let mut certs: Vec<&[u8]> = Vec::new();
    while let Some(tag) = sr.peek_tag() {
        if tag == der::SET {
            break;
        }
        let f = sr.next()?;
        if f.tag == der::ctx(0) {
            let mut cr = f.reader();
            while !cr.is_empty() {
                let c = cr.next()?;
                if c.tag == der::SEQUENCE {
                    certs.push(c.raw);
                }
            }
        } else if f.tag == der::ctx(1) {
            out.revocation.read_signed_data(&f);
        }
    }
    let signer_infos = sr.expect(der::SET)?;
    let si = signer_infos.reader().next().map_err(|_| "no signer")?.expect(der::SEQUENCE)?;

    // Encapsulated content (present in the older PDF form that signs a SHA-1 of the ranges).
    let mut er = encap.reader();
    er.expect(der::OID)?;
    let econtent = match er.optional(der::ctx(0))? {
        Some(t) => Some(t.reader().next()?.octets()?),
        None => None,
    };

    let mut sir = si.reader();
    sir.expect(der::INTEGER)?;
    let sid = sir.next()?;
    let digest_alg = sir.expect(der::SEQUENCE)?;
    let digest_oid = digest_alg.reader().expect(der::OID)?.oid()?;
    let hash = Hash::from_oid(&digest_oid).ok_or_else(|| format!("unsupported digest algorithm {digest_oid}"))?;
    out.digest_algorithm = hash.name().to_string();
    let signed_attrs = sir.optional(der::ctx(0))?;
    let sig_alg = sir.expect(der::SEQUENCE)?;
    let signature = sir.expect(der::OCTET_STRING)?.octets()?;

    // Certificates: find the signer, then order the rest.
    let parsed: Vec<_> = certs.iter().filter_map(|c| parse_cert(c).ok().map(|p| (*c, p))).collect();
    let signer_idx = parsed.iter().position(|(_, c)| match sid.tag {
        der::SEQUENCE => {
            let mut ir = sid.reader();
            let (Ok(issuer), Ok(serial)) = (ir.next(), ir.next()) else { return false };
            c.issuer.raw == issuer.raw && c.serial.uint_bytes().ok() == serial.uint_bytes().ok()
        }
        t if t & 0x1F == 0 && t & 0xC0 == 0x80 => sid.octets().ok().as_deref() == Some(&c.subject_key_id()[..]),
        _ => false,
    });
    let mut order: Vec<usize> = Vec::new();
    if let Some(i) = signer_idx {
        out.signer = cert_info(parsed[i].0).ok();
        let mut cur = i;
        loop {
            let issuer = parsed[cur].1.issuer.raw;
            if parsed[cur].1.subject.raw == issuer {
                break;
            }
            match (0..parsed.len()).find(|&j| j != i && !order.contains(&j) && parsed[j].1.subject.raw == issuer) {
                Some(j) => {
                    order.push(j);
                    cur = j;
                }
                None => break,
            }
        }
    }
    for j in 0..parsed.len() {
        if Some(j) != signer_idx && !order.contains(&j) {
            order.push(j);
        }
    }
    out.chain = order.iter().filter_map(|&j| cert_info(parsed[j].0).ok()).collect();

    // The data the signer digested: the encapsulated content, or the signed parts.
    let content: Vec<&[u8]> = match &econtent {
        Some(e) => vec![e.as_slice()],
        None => parts.to_vec(),
    };
    // With encapsulated content, that content must be the digest (or a copy) of the parts.
    out.econtent = econtent.clone();
    let econtent_ok = match &econtent {
        None => true,
        Some(_) if enveloped => true,
        Some(e) => match hash_by_len(e.len()) {
            Some(h) if e.len() != parts.iter().map(|p| p.len()).sum::<usize>() => h.digest(parts) == *e,
            _ => parts.concat() == *e,
        },
    };

    let key = match signer_idx {
        Some(i) => Some(spki_key(&parsed[i].1.spki)),
        None => None,
    };
    out.signature_value = signature.clone();
    if let Some(i) = signer_idx {
        out.signer_der = Some(parsed[i].0.to_vec());
        out.certs.push(parsed[i].0.to_vec());
    }
    out.certs.extend(order.iter().map(|&j| parsed[j].0.to_vec()));
    // Unsigned attributes: a time stamp.
    if let Ok(Some(ua)) = sir.optional(der::ctx(1)) {
        let mut ar = ua.reader();
        while let Ok(a) = ar.expect(der::SEQUENCE) {
            let mut a_r = a.reader();
            let oid = a_r.expect(der::OID).and_then(|o| o.oid()).unwrap_or_default();
            if let Ok(v) = a_r.expect(der::SET).and_then(|s| s.reader().next()) {
                match oid.as_str() {
                    ATTR_TIMESTAMP => out.timestamp_token = Some(v.raw.to_vec()),
                    ATTR_REVOCATION_VALUES => out.revocation.read_archival(&v),
                    _ => {}
                }
            }
        }
    }

    match signed_attrs {
        Some(attrs) => {
            let mut message_digest = None;
            let mut ar = attrs.reader();
            while !ar.is_empty() {
                let a = ar.expect(der::SEQUENCE)?;
                let mut a_r = a.reader();
                let oid = a_r.expect(der::OID)?.oid()?;
                let Ok(val) = a_r.expect(der::SET).and_then(|s| s.reader().next()) else { continue };
                match oid.as_str() {
                    ATTR_MESSAGE_DIGEST => message_digest = Some(val.octets()?),
                    ATTR_REVOCATION_ARCHIVAL => out.revocation.read_archival(&val),
                    ATTR_SIGNING_TIME => out.signing_time = der::parse_time(&val).ok().map(der::iso),
                    _ => {}
                }
            }
            let md = message_digest.ok_or("signed attributes lack the message digest")?;
            out.digest_ok = econtent_ok && hash.digest(&content) == md;
            let mut set = attrs.raw.to_vec();
            set[0] = der::SET;
            match key {
                None => return Err("signer certificate not found".into()),
                Some(Err(e)) => return Err(e),
                Some(Ok(k)) => out.signature_ok = verify_any(&k, &sig_alg, hash, &[&set], &signature)?,
            }
        }
        None => match key {
            None => return Err("signer certificate not found".into()),
            Some(Err(e)) => return Err(e),
            Some(Ok(k)) => {
                out.signature_ok = verify_any(&k, &sig_alg, hash, &content, &signature)?;
                out.digest_ok = econtent_ok && out.signature_ok;
            }
        },
    }
    Ok(())
}
