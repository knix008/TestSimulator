//! RFC 3161 time stamps: requests, responses, tokens and their checks; and certificate paths to
//! trusted roots.

use super::cms::{cms_build, cms_verify_enveloped, CT_TSTINFO};
use super::der;
use super::revocation::is_authority;
use super::x509::{cert_info, cert_signed_by, parse_cert, CertInfo};
use super::{oids, sha256, Hash, Identity};
use serde::Serialize;

/// A time-stamp request for data whose SHA-256 is `hash`.
pub fn ts_request(hash: &[u8; 32], nonce: &[u8]) -> Vec<u8> {
    let imprint = der::seq(&[&der::alg(oids::SHA256, Some(&der::null())), &der::octets(hash)]);
    der::seq(&[&der::small_int(1), &imprint, &der::uint(nonce), &der::boolean(true)])
}

/// The token of a time-stamp response (an error when the server refused).
pub fn ts_token(resp: &[u8]) -> Result<Vec<u8>, String> {
    let r = der::parse_one(resp)?.expect(der::SEQUENCE)?;
    let mut rr = r.reader();
    let status = rr.expect(der::SEQUENCE)?;
    let code = status.reader().expect(der::INTEGER)?.small_uint()?;
    if code > 1 {
        return Err(format!("the time-stamp server refused the request (status {code})"));
    }
    Ok(rr.expect(der::SEQUENCE)?.raw.to_vec())
}

/// What a time-stamp token says, and whether it holds.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TsCheck {
    /// ISO 8601 UTC.
    pub time: String,
    /// The time-stamp authority (its certificate's name).
    pub authority: String,
    /// The token is signed correctly and covers the signature value.
    pub valid: bool,
    pub error: Option<String>,
    #[serde(skip)]
    pub certs: Vec<Vec<u8>>,
    #[serde(skip)]
    pub unix: Option<i64>,
    /// The authority's certificate (DER).
    #[serde(skip)]
    pub signer: Option<Vec<u8>>,
    /// Revocation data carried in the token.
    #[serde(skip)]
    pub revocation: super::revocation::Embedded,
}

/// Check a token against the signature value it should cover.
pub fn ts_check(token: &[u8], signature_value: &[u8]) -> TsCheck {
    let c = cms_verify_enveloped(token);
    let mut out = TsCheck { authority: c.signer.as_ref().map(|s| s.subject.clone()).unwrap_or_default(), certs: c.certs.clone(), signer: c.signer_der.clone(), revocation: c.revocation.clone(), ..Default::default() };
    let Some(info) = c.econtent.as_ref() else {
        out.error = Some(c.error.unwrap_or_else(|| "the time stamp has no content".into()));
        return out;
    };
    let parsed = (|| -> Result<(Hash, Vec<u8>, i64), String> {
        let t = der::parse_one(info)?.expect(der::SEQUENCE)?;
        let mut r = t.reader();
        r.expect(der::INTEGER)?;
        r.expect(der::OID)?;
        let imprint = r.expect(der::SEQUENCE)?;
        let mut ir = imprint.reader();
        let alg = ir.expect(der::SEQUENCE)?.reader().expect(der::OID)?.oid()?;
        let h = Hash::from_oid(&alg).ok_or("unsupported digest in the time stamp")?;
        let digest = ir.expect(der::OCTET_STRING)?.octets()?;
        r.expect(der::INTEGER)?;
        let time = der::parse_time(&r.expect(der::GENERALIZED_TIME)?)?;
        Ok((h, digest, time))
    })();
    match parsed {
        Ok((h, digest, time)) => {
            out.time = der::iso(time);
            out.unix = Some(time);
            let covers = h.digest(&[signature_value]) == digest;
            out.valid = covers && c.digest_ok && c.signature_ok;
            if !covers {
                out.error = Some("the time stamp is for other data".into());
            } else if let Some(e) = c.error {
                out.error = Some(e);
            } else if !out.valid {
                out.error = Some("the time stamp's signature does not hold".into());
            }
        }
        Err(e) => out.error = Some(e),
    }
    out
}

/// Answer a time-stamp request (a responder, for tests and for one's own time-stamp authority).
pub fn ts_respond(req: &[u8], id: &Identity, time: i64, serial: u64) -> Result<Vec<u8>, String> {
    let r = der::parse_one(req)?.expect(der::SEQUENCE)?;
    let mut rr = r.reader();
    rr.expect(der::INTEGER)?;
    let imprint = rr.expect(der::SEQUENCE)?.raw.to_vec();
    let mut nonce = None;
    while let Ok(f) = rr.next() {
        if f.tag == der::INTEGER {
            nonce = Some(f.raw.to_vec());
        }
    }
    let (y, mo, d, h, mi, s) = der::unix_to_parts(time);
    let gen_time = der::tlv(der::GENERALIZED_TIME, format!("{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}Z").as_bytes());
    let mut parts: Vec<Vec<u8>> = vec![der::small_int(1), der::oid("1.2.3.4.1"), imprint, der::small_int(serial), gen_time];
    if let Some(n) = nonce {
        parts.push(n);
    }
    let info = der::seq(&parts.iter().map(|p| p.as_slice()).collect::<Vec<_>>());
    let token = cms_build(&sha256(&info), id, Some(time), Some((CT_TSTINFO, &info)), None)?;
    let status = der::seq(&[&der::small_int(0)]);
    Ok(der::seq(&[&status, &token]))
}

/// Where a signer's certificate leads.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainCheck {
    /// The path ends at a trusted certificate and every link holds.
    pub trusted: bool,
    /// Where the trusted certificate came from: "list" (the user's) or "system".
    pub source: String,
    /// Signer first, then each issuer.
    pub path: Vec<CertInfo>,
    /// The same certificates, DER.
    #[serde(skip)]
    pub ders: Vec<Vec<u8>>,
    pub problem: Option<String>,
}

fn same_cert(a: &[u8], b: &[u8]) -> bool {
    if a == b {
        return true;
    }
    match (parse_cert(a), parse_cert(b)) {
        (Ok(x), Ok(y)) => x.subject.raw == y.subject.raw && x.spki.raw == y.spki.raw,
        _ => false,
    }
}

/// Follow issuers from `signer` through `pool` to one of `anchors` (certificate, source). Validity
/// periods are checked at `at` (Unix time) when given.
pub fn check_chain(signer: &[u8], pool: &[Vec<u8>], anchors: &[(Vec<u8>, &'static str)], at: Option<i64>) -> ChainCheck {
    let mut out = ChainCheck::default();
    let mut path: Vec<Vec<u8>> = vec![signer.to_vec()];
    let mut cur = signer.to_vec();
    for _ in 0..12 {
        if let Some((_, src)) = anchors.iter().find(|(a, _)| same_cert(a, &cur)) {
            out.trusted = true;
            out.source = src.to_string();
            break;
        }
        let Ok(c) = parse_cert(&cur) else {
            out.problem = Some("a certificate cannot be read".into());
            break;
        };
        let issuer_name = c.issuer.raw.to_vec();
        let self_issued = c.issuer.raw == c.subject.raw;
        let issued_by = |cand: &[u8]| parse_cert(cand).is_ok_and(|p| p.subject.raw == issuer_name.as_slice()) && cert_signed_by(&cur, cand);
        // A certificate that is not an authority's cannot vouch for another (old ones carry no extensions).
        let authority = |cand: &[u8]| parse_cert(cand).is_ok_and(|p| p.extensions.is_empty() || is_authority(&p));
        if let Some((a, src)) = anchors.iter().find(|(a, _)| !self_issued && issued_by(a)) {
            path.push(a.clone());
            out.trusted = true;
            out.source = src.to_string();
            break;
        }
        if self_issued {
            out.problem = Some(if path.len() == 1 { "self-signed certificate that is not trusted" } else { "the root certificate is not trusted" }.into());
            break;
        }
        match pool.iter().find(|p| !path.iter().any(|q| q == *p) && authority(p) && issued_by(p)) {
            Some(p) => {
                path.push(p.clone());
                cur = p.clone();
            }
            None => {
                out.problem = Some("the issuer's certificate is missing".into());
                break;
            }
        }
    }
    out.path = path.iter().filter_map(|c| cert_info(c).ok()).collect();
    out.ders = path;
    if let Some(t) = at {
        let when = der::iso(t);
        if out.path.iter().any(|c| !(c.not_before.as_str() <= when.as_str() && when.as_str() <= c.not_after.as_str())) {
            out.trusted = false;
            out.problem.get_or_insert_with(|| "a certificate was not valid at the time of signing".into());
        }
    }
    out
}

/// Certificates from a file: DER, or PEM with one or more certificates.
pub fn certs_from_file(data: &[u8]) -> Result<Vec<Vec<u8>>, String> {
    if data.first() == Some(&der::SEQUENCE) && parse_cert(data).is_ok() {
        return Ok(vec![data.to_vec()]);
    }
    use base64::Engine as _;
    let text = String::from_utf8_lossy(data);
    let mut out = Vec::new();
    let mut rest = text.as_ref();
    while let Some(a) = rest.find("-----BEGIN CERTIFICATE-----") {
        let body = &rest[a + 27..];
        let Some(b) = body.find("-----END CERTIFICATE-----") else { break };
        let b64: String = body[..b].chars().filter(|c| !c.is_whitespace()).collect();
        if let Ok(der_bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
            if parse_cert(&der_bytes).is_ok() {
                out.push(der_bytes);
            }
        }
        rest = &body[b..];
    }
    if out.is_empty() {
        return Err("no certificate in the file".into());
    }
    Ok(out)
}
