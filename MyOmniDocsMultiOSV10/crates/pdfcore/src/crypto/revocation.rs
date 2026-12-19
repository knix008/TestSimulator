//! Certificate revocation: OCSP (RFC 6960) requests and responses and certificate revocation lists
//! (RFC 5280). Everything read here is checked: who signed it, which certificate it speaks about,
//! when it holds. Nothing is fetched; the host brings the bytes.

use super::der::{self, Tlv};
use super::x509::{cert_signed_by, display_name, key_id, parse_cert, sign_sha256, Cert};
use super::{oids, sha1, sha256, spki_key, verify_any, Hash, Identity};
use std::collections::HashMap;

const EXT_AIA: &str = "1.3.6.1.5.5.7.1.1";
const AD_OCSP: &str = "1.3.6.1.5.5.7.48.1";
const AD_CA_ISSUERS: &str = "1.3.6.1.5.5.7.48.2";
const EXT_CRL_POINTS: &str = "2.5.29.31";
const EXT_EKU: &str = "2.5.29.37";
const EXT_KEY_USAGE: &str = "2.5.29.15";
const EXT_CRL_REASON: &str = "2.5.29.21";
const EXT_DELTA_CRL: &str = "2.5.29.27";
const EXT_ISSUING_POINT: &str = "2.5.29.28";
const EXT_CRL_NUMBER: &str = "2.5.29.20";
const EXT_AUTHORITY_KEY: &str = "2.5.29.35";
const OCSP_BASIC: &str = "1.3.6.1.5.5.7.48.1.1";
const OCSP_NONCE: &str = "1.3.6.1.5.5.7.48.1.2";
const OCSP_NOCHECK: &str = "1.3.6.1.5.5.7.48.1.5";
/// Extended key usage of an OCSP responder's certificate.
pub const EKU_OCSP: &str = "1.3.6.1.5.5.7.3.9";
const ENUMERATED: u8 = 0x0A;

/// Clocks may differ by this much.
pub const SKEW: i64 = 300;
/// How long an answer without a "next update" counts as fresh.
const NO_NEXT: i64 = 86_400;

/// Where a certificate says its status and its issuer's certificate can be had.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sources {
    pub ocsp: Vec<String>,
    pub crl: Vec<String>,
    pub issuers: Vec<String>,
}

fn uri(t: &Tlv) -> Option<String> {
    (t.tag == der::ctx_prim(6)).then(|| String::from_utf8_lossy(t.content).into_owned()).filter(|u| u.starts_with("http://") || u.starts_with("https://"))
}

/// The addresses in a certificate's authority information access and CRL distribution points.
pub fn sources(cert: &[u8]) -> Sources {
    let mut out = Sources::default();
    let Ok(c) = parse_cert(cert) else { return out };
    if let Some(Ok(list)) = c.extension(EXT_AIA).map(der::parse_one) {
        let mut r = list.reader();
        while let Ok(ad) = r.next() {
            let mut a = ad.reader();
            let (Ok(method), Ok(place)) = (a.next().and_then(|o| o.oid()), a.next()) else { continue };
            let Some(u) = uri(&place) else { continue };
            match method.as_str() {
                AD_OCSP => out.ocsp.push(u),
                AD_CA_ISSUERS => out.issuers.push(u),
                _ => {}
            }
        }
    }
    if let Some(Ok(list)) = c.extension(EXT_CRL_POINTS).map(der::parse_one) {
        let mut r = list.reader();
        while let Ok(dp) = r.next() {
            // DistributionPoint { distributionPoint [0] { fullName [0] GeneralNames } … }
            let Some(full) = dp.reader().next().ok().filter(|t| t.tag == der::ctx(0)).and_then(|t| t.reader().next().ok()).filter(|t| t.tag == der::ctx(0)) else { continue };
            let mut names = full.reader();
            while let Ok(g) = names.next() {
                out.crl.extend(uri(&g));
            }
        }
    }
    out
}

/// Why a piece of evidence does not count: a code the page translates, with details.
#[derive(Clone, Debug, PartialEq)]
pub struct Problem {
    pub code: &'static str,
    pub detail: String,
}

impl Problem {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Problem { code, detail: detail.into() }
    }
}

fn malformed(e: String) -> Problem {
    Problem::new("malformed", e)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Ocsp,
    Crl,
}

#[derive(Clone, Debug, PartialEq)]
pub enum State {
    Good,
    /// Time of revocation and its reason code.
    Revoked(i64, Option<u64>),
    /// The responder does not know the certificate.
    Unknown,
}

/// What one OCSP response or revocation list, correctly signed, says about one certificate.
#[derive(Clone, Debug)]
pub struct Verdict {
    pub kind: Kind,
    pub state: State,
    pub this_update: i64,
    pub next_update: Option<i64>,
    /// Who signed the answer.
    pub by: String,
    /// The certificate of a delegated OCSP responder.
    pub responder: Option<Vec<u8>>,
    /// That certificate asks not to be checked for revocation itself.
    pub no_check: bool,
}

impl Verdict {
    /// End of the period in which the answer is current.
    pub fn until(&self) -> i64 {
        self.next_update.unwrap_or(self.this_update + NO_NEXT)
    }

    /// Whether the answer was current at `t`.
    pub fn current(&self, t: i64) -> bool {
        self.this_update - SKEW <= t && t <= self.until() + SKEW
    }
}

// ---------------------------------------------------------------- OCSP

/// CertID with SHA-1 hashes, the form every responder accepts.
fn cert_id(cert: &Cert, issuer: &Cert) -> Vec<u8> {
    der::seq(&[&der::alg(oids::SHA1, Some(&der::null())), &der::octets(&sha1(issuer.subject.raw)), &der::octets(&key_id(&issuer.spki)), cert.serial.raw])
}

/// An OCSP request for `cert`, issued by `issuer`.
pub fn ocsp_request(cert: &[u8], issuer: &[u8], nonce: &[u8]) -> Result<Vec<u8>, String> {
    let (c, i) = (parse_cert(cert)?, parse_cert(issuer)?);
    let list = der::seq(&[&der::seq(&[&cert_id(&c, &i)])]);
    let ext = der::tlv(der::ctx(2), &der::seq(&[&der::seq(&[&der::oid(OCSP_NONCE), &der::octets(&der::octets(nonce))])]));
    Ok(der::seq(&[&der::seq(&[&list, &ext])]))
}

/// The value of an extension in a list of them.
fn find_extension<'a>(list: &Tlv<'a>, oid: &str) -> Option<&'a [u8]> {
    let mut r = list.reader();
    while let Ok(e) = r.next() {
        let mut er = e.reader();
        if er.next().ok()?.oid().as_deref() == Ok(oid) {
            er.optional(der::BOOLEAN).ok()?;
            return er.next().ok().map(|v| v.content);
        }
    }
    None
}

/// The nonce of an OCSP request.
pub fn request_nonce(req: &[u8]) -> Option<Vec<u8>> {
    let tbs = der::parse_one(req).ok()?.reader().next().ok()?;
    let mut r = tbs.reader();
    while let Ok(f) = r.next() {
        if f.tag == der::ctx(2) {
            return find_extension(&f.reader().next().ok()?, OCSP_NONCE).map(|v| v.to_vec());
        }
    }
    None
}

fn enumerated(t: &Tlv) -> Option<u64> {
    (t.tag == ENUMERATED && t.content.len() == 1).then(|| t.content[0] as u64)
}

/// The BasicOCSPResponse inside an OCSPResponse (a bare one is taken as it is).
fn basic_response(data: &[u8]) -> Result<Vec<u8>, Problem> {
    let top = der::parse_one(data).and_then(|t| t.expect(der::SEQUENCE)).map_err(malformed)?;
    let mut r = top.reader();
    let first = r.next().map_err(malformed)?;
    if first.tag != ENUMERATED {
        return Ok(top.raw.to_vec());
    }
    if enumerated(&first) != Some(0) {
        // 1 malformed request, 2 internal error, 3 try later, 5 signature required, 6 unauthorized
        return Err(Problem::new("responderError", enumerated(&first).map(|s| s.to_string()).unwrap_or_default()));
    }
    let inner = (|| {
        let b = r.expect(der::ctx(0))?.reader().expect(der::SEQUENCE)?;
        let mut br = b.reader();
        if br.expect(der::OID)?.oid()? != OCSP_BASIC {
            return Err("unknown response type".to_string());
        }
        br.expect(der::OCTET_STRING)?.octets()
    })();
    inner.map_err(malformed)
}

/// An OCSPResponse (the form the document security store keeps), also from a bare basic response.
pub fn full_response(data: &[u8]) -> Vec<u8> {
    let wrapped = der::parse_one(data).ok().and_then(|t| t.reader().next().ok()).is_some_and(|f| f.tag == ENUMERATED);
    if wrapped {
        return data.to_vec();
    }
    let bytes = der::seq(&[&der::oid(OCSP_BASIC), &der::octets(data)]);
    der::seq(&[&der::tlv(ENUMERATED, &[0]), &der::tlv(der::ctx(0), &bytes)])
}

fn has_eku(c: &Cert, oid: &str) -> bool {
    let Some(Ok(list)) = c.extension(EXT_EKU).map(der::parse_one) else { return false };
    let mut r = list.reader();
    while let Ok(o) = r.next() {
        if o.oid().as_deref() == Ok(oid) {
            return true;
        }
    }
    false
}

/// Whether the key usage extension (when there is one) allows bit `bit`.
fn key_usage(c: &Cert, bit: usize) -> bool {
    match c.extension(EXT_KEY_USAGE).map(der::parse_one) {
        Some(Ok(b)) => b.bits().is_ok_and(|v| v.get(bit / 8).is_some_and(|x| x & (0x80 >> (bit % 8)) != 0)),
        _ => true,
    }
}

fn signed_by(key_cert: &Cert, alg: &Tlv, tbs: &[u8], sig: &[u8]) -> bool {
    let Ok(key) = spki_key(&key_cert.spki) else { return false };
    let Ok(oid) = alg.reader().expect(der::OID).and_then(|o| o.oid()) else { return false };
    let h = Hash::from_oid(&oid).unwrap_or(Hash::Sha256);
    verify_any(&key, alg, h, &[tbs], sig).unwrap_or(false)
}

fn in_period(c: &Cert, t: i64) -> bool {
    let (Ok(a), Ok(b)) = (der::parse_time(&c.not_before), der::parse_time(&c.not_after)) else { return false };
    a - SKEW <= t && t <= b + SKEW
}

/// The parts of a BasicOCSPResponse.
struct Basic<'a> {
    tbs: Tlv<'a>,
    alg: Tlv<'a>,
    sig: &'a [u8],
    certs: Vec<&'a [u8]>,
    responder: Tlv<'a>,
    produced: i64,
    responses: Tlv<'a>,
    extensions: Option<Tlv<'a>>,
}

fn parse_basic(data: &[u8]) -> Result<Basic<'_>, String> {
    let mut r = der::parse_one(data)?.expect(der::SEQUENCE)?.reader();
    let tbs = r.expect(der::SEQUENCE)?;
    let alg = r.expect(der::SEQUENCE)?;
    let sig = r.expect(der::BIT_STRING)?.bits()?;
    let mut certs = Vec::new();
    if let Some(list) = r.optional(der::ctx(0))? {
        let mut cr = list.reader().expect(der::SEQUENCE)?.reader();
        while !cr.is_empty() {
            certs.push(cr.next()?.raw);
        }
    }
    let mut t = tbs.reader();
    t.optional(der::ctx(0))?;
    let responder = t.next()?;
    let produced = der::parse_time(&t.expect(der::GENERALIZED_TIME)?)?;
    let responses = t.expect(der::SEQUENCE)?;
    let extensions = t.optional(der::ctx(1))?.map(|e| e.reader().next()).transpose()?;
    Ok(Basic { tbs, alg, sig, certs, responder, produced, responses, extensions })
}

/// What an OCSP response says about `cert`. The answer must be signed by the issuer, or by a
/// certificate the issuer gave the right to answer; with `nonce`, a different nonce is refused (one
/// that is missing is allowed: many responders answer from a prepared store).
pub fn check_ocsp(data: &[u8], cert: &[u8], issuer: &[u8], nonce: Option<&[u8]>, now: i64) -> Result<Verdict, Problem> {
    let basic = basic_response(data)?;
    let (c, i) = (parse_cert(cert).map_err(malformed)?, parse_cert(issuer).map_err(malformed)?);
    let b = parse_basic(&basic).map_err(malformed)?;

    // The one who answered.
    let is_responder = |x: &Cert| match b.responder.tag {
        t if t == der::ctx(1) => b.responder.reader().next().is_ok_and(|n| n.raw == x.subject.raw),
        t if t == der::ctx(2) => b.responder.reader().next().is_ok_and(|k| k.content == key_id(&x.spki).as_slice()),
        _ => false,
    };
    let mut delegate = None;
    let mut no_check = false;
    let by;
    if is_responder(&i) {
        if !signed_by(&i, &b.alg, b.tbs.raw, b.sig) {
            return Err(Problem::new("badSignature", ""));
        }
        by = display_name(&i.subject);
    } else {
        let Some((raw, d)) = b.certs.iter().filter_map(|x| parse_cert(x).ok().map(|p| (*x, p))).find(|(_, p)| is_responder(p)) else {
            return Err(Problem::new("wrongResponder", ""));
        };
        let who = display_name(&d.subject);
        if d.issuer.raw != i.subject.raw || !cert_signed_by(raw, issuer) {
            return Err(Problem::new("wrongResponder", who));
        }
        if !has_eku(&d, EKU_OCSP) {
            return Err(Problem::new("notAllowedToAnswer", who));
        }
        if !in_period(&d, b.produced) {
            return Err(Problem::new("responderExpired", who));
        }
        if !signed_by(&d, &b.alg, b.tbs.raw, b.sig) {
            return Err(Problem::new("badSignature", ""));
        }
        no_check = d.extension(OCSP_NOCHECK).is_some();
        by = who;
        delegate = Some(raw.to_vec());
    }
    if let Some((want, got)) = nonce.zip(b.extensions.as_ref().and_then(|l| find_extension(l, OCSP_NONCE))) {
        if got != want {
            return Err(Problem::new("badNonce", ""));
        }
    }
    if b.produced > now + SKEW {
        return Err(Problem::new("notYetValid", der::iso(b.produced)));
    }

    // The entry about this certificate (the newest one).
    let key_bits = (|| {
        let mut k = i.spki.reader();
        k.next()?;
        k.next()?.bits()
    })()
    .map_err(malformed)?;
    let mut best: Option<Verdict> = None;
    let mut rr = b.responses.reader();
    while !rr.is_empty() {
        let one = (|| -> Result<Option<Verdict>, String> {
            let mut s = rr.expect(der::SEQUENCE)?.reader();
            let mut id = s.expect(der::SEQUENCE)?.reader();
            let hash = Hash::from_oid(&id.expect(der::SEQUENCE)?.reader().expect(der::OID)?.oid()?);
            let name_hash = id.expect(der::OCTET_STRING)?.octets()?;
            let key_hash = id.expect(der::OCTET_STRING)?.octets()?;
            let serial = id.expect(der::INTEGER)?;
            let Some(hash) = hash else { return Ok(None) };
            if serial.uint_bytes()? != c.serial.uint_bytes()? || name_hash != hash.digest(&[i.subject.raw]) || key_hash != hash.digest(&[key_bits]) {
                return Ok(None);
            }
            let status = s.next()?;
            let state = match status.tag & 0x1F {
                0 => State::Good,
                1 => {
                    let mut q = status.reader();
                    let t = der::parse_time(&q.expect(der::GENERALIZED_TIME)?)?;
                    State::Revoked(t, q.optional(der::ctx(0))?.and_then(|x| x.reader().next().ok()).and_then(|e| enumerated(&e)))
                }
                _ => State::Unknown,
            };
            let this_update = der::parse_time(&s.expect(der::GENERALIZED_TIME)?)?;
            let next_update = s.optional(der::ctx(0))?.map(|x| x.reader().next().and_then(|t| der::parse_time(&t))).transpose()?;
            Ok(Some(Verdict { kind: Kind::Ocsp, state, this_update, next_update, by: by.clone(), responder: delegate.clone(), no_check }))
        })()
        .map_err(malformed)?;
        if let Some(v) = one {
            if best.as_ref().is_none_or(|b| v.this_update > b.this_update) {
                best = Some(v);
            }
        }
    }
    let v = best.ok_or_else(|| Problem::new("wrongCert", ""))?;
    if v.this_update > now + SKEW {
        return Err(Problem::new("notYetValid", der::iso(v.this_update)));
    }
    Ok(v)
}

// ---------------------------------------------------------------- revocation lists

/// Signed part, signature algorithm and signature of a revocation list.
fn crl_parts(data: &[u8]) -> Result<(Tlv<'_>, Tlv<'_>, &[u8]), String> {
    let mut r = der::parse_one(data)?.expect(der::SEQUENCE)?.reader();
    Ok((r.expect(der::SEQUENCE)?, r.expect(der::SEQUENCE)?, r.expect(der::BIT_STRING)?.bits()?))
}

/// DER of a revocation list given as DER or PEM.
pub fn crl_der(data: &[u8]) -> Option<Vec<u8>> {
    use base64::Engine as _;
    if data.first() == Some(&der::SEQUENCE) {
        crl_parts(data).ok()?;
        return der::parse_one(data).ok().map(|t| t.raw.to_vec());
    }
    let s = String::from_utf8_lossy(data);
    let a = s.find("-----BEGIN X509 CRL-----")? + 24;
    let b = a + s[a..].find("-----END X509 CRL-----")?;
    let body: String = s[a..b].chars().filter(|c| !c.is_whitespace()).collect();
    let d = base64::engine::general_purpose::STANDARD.decode(body).ok()?;
    crl_parts(&d).is_ok().then_some(d)
}

/// Refuses lists that do not cover `cert` in full (delta lists, lists for other kinds of holders).
fn check_scope(exts: &Tlv, cert: &Cert) -> Result<(), Problem> {
    let mut r = exts.reader();
    while let Ok(e) = r.next() {
        let mut er = e.reader();
        let oid = er.next().and_then(|o| o.oid()).map_err(malformed)?;
        let critical = er.optional(der::BOOLEAN).map_err(malformed)?.is_some_and(|b| b.content.first().is_some_and(|&x| x != 0));
        let value = er.next().map_err(malformed)?.content;
        match oid.as_str() {
            EXT_DELTA_CRL => return Err(Problem::new("partialList", "delta")),
            EXT_ISSUING_POINT => {
                let authority = is_authority(cert);
                let mut f = der::parse_one(value).map_err(malformed)?.reader();
                while let Ok(x) = f.next() {
                    let on = x.content.first().is_some_and(|&b| b != 0);
                    let limit = match x.tag & 0x1F {
                        1 if on && authority => "end users only",
                        2 if on && !authority => "authorities only",
                        3 => "some reasons only",
                        4 if on => "indirect",
                        5 if on => "attribute certificates only",
                        _ => continue,
                    };
                    return Err(Problem::new("partialList", limit));
                }
            }
            _ if critical => return Err(Problem::new("unsupported", oid)),
            _ => {}
        }
    }
    Ok(())
}

/// What a revocation list says about `cert`. The list must be the issuer's own and signed by it.
pub fn check_crl(data: &[u8], cert: &[u8], issuer: &[u8], now: i64) -> Result<Verdict, Problem> {
    let (c, i) = (parse_cert(cert).map_err(malformed)?, parse_cert(issuer).map_err(malformed)?);
    let (tbs, alg, sig) = crl_parts(data).map_err(malformed)?;
    let parsed = (|| -> Result<_, String> {
        let mut t = tbs.reader();
        t.optional(der::INTEGER)?;
        t.expect(der::SEQUENCE)?;
        let name = t.expect(der::SEQUENCE)?;
        let this_update = der::parse_time(&t.next()?)?;
        let next_update = match t.peek_tag() {
            Some(der::UTC_TIME | der::GENERALIZED_TIME) => Some(der::parse_time(&t.next()?)?),
            _ => None,
        };
        let list = t.optional(der::SEQUENCE)?;
        let exts = t.optional(der::ctx(0))?.map(|e| e.reader().next()).transpose()?;
        Ok((name, this_update, next_update, list, exts))
    })();
    let (name, this_update, next_update, list, exts) = parsed.map_err(malformed)?;
    if name.raw != c.issuer.raw {
        return Err(Problem::new("wrongCert", display_name(&name)));
    }
    if !key_usage(&i, 6) {
        return Err(Problem::new("notAllowedToAnswer", display_name(&i.subject)));
    }
    if !signed_by(&i, &alg, tbs.raw, sig) {
        return Err(Problem::new("badSignature", ""));
    }
    if this_update > now + SKEW {
        return Err(Problem::new("notYetValid", der::iso(this_update)));
    }
    if let Some(exts) = &exts {
        check_scope(exts, &c)?;
    }
    let mut state = State::Good;
    if let Some(list) = list {
        let want = c.serial.uint_bytes().map_err(malformed)?;
        let mut r = list.reader();
        while !r.is_empty() {
            let mut e = r.next().map_err(malformed)?.reader();
            if e.next().and_then(|s| s.uint_bytes()).map_err(malformed)? != want {
                continue;
            }
            let t = e.next().and_then(|t| der::parse_time(&t)).map_err(malformed)?;
            let exts = e.optional(der::SEQUENCE).ok().flatten();
            let reason = exts.and_then(|x| find_extension(&x, EXT_CRL_REASON)).and_then(|v| der::parse_one(v).ok()).and_then(|v| enumerated(&v));
            state = State::Revoked(t, reason);
            break;
        }
    }
    Ok(Verdict { kind: Kind::Crl, state, this_update, next_update, by: display_name(&i.subject), responder: None, no_check: true })
}

/// Basic constraints say the certificate is an authority's.
pub(crate) fn is_authority(c: &Cert) -> bool {
    let first = c.extension("2.5.29.19").and_then(|v| der::parse_one(v).ok()).and_then(|s| s.reader().next().ok());
    first.is_some_and(|b| b.tag == der::BOOLEAN && b.content.first().is_some_and(|&x| x != 0))
}

// ---------------------------------------------------------------- evidence inside signatures

/// OCSP responses and revocation lists found in a signature.
#[derive(Clone, Debug, Default)]
pub struct Embedded {
    pub ocsp: Vec<Vec<u8>>,
    pub crl: Vec<Vec<u8>>,
}

fn elements(t: &Tlv) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut r = t.reader();
    while let Ok(x) = r.next() {
        out.push(x.raw.to_vec());
    }
    out
}

impl Embedded {
    /// The revocation archival signed attribute (`[0]` lists, `[1]` OCSP responses) or the CAdES
    /// `revocation-values` unsigned attribute (the same layout with bare basic responses).
    pub(crate) fn read_archival(&mut self, value: &Tlv) {
        let mut r = value.reader();
        while let Ok(f) = r.next() {
            let Ok(list) = f.reader().next() else { continue };
            match f.tag {
                t if t == der::ctx(0) => self.crl.extend(elements(&list)),
                t if t == der::ctx(1) => self.ocsp.extend(elements(&list)),
                _ => {}
            }
        }
    }

    /// The `crls` field of signed data: lists, or other formats (an OCSP response, RFC 5940).
    pub(crate) fn read_signed_data(&mut self, field: &Tlv) {
        let mut r = field.reader();
        while let Ok(x) = r.next() {
            if x.tag == der::SEQUENCE {
                self.crl.push(x.raw.to_vec());
            } else if x.tag == der::ctx(1) {
                let mut o = x.reader();
                if o.next().and_then(|t| t.oid()).as_deref() == Ok("1.3.6.1.5.5.7.16.2") {
                    self.ocsp.extend(o.next().ok().map(|v| v.raw.to_vec()));
                }
            }
        }
    }
}

// ---------------------------------------------------------------- answering (a small authority)

/// How the small responder answers (the tests make broken answers with it too).
#[derive(Clone, Debug, Default)]
pub struct Answer {
    pub now: i64,
    /// Seconds until the next update; none leaves it out.
    pub next: Option<i64>,
    /// Serial numbers (upper-case hex) and when they were revoked, with a reason code.
    pub revoked: HashMap<String, (i64, Option<u64>)>,
    /// Serial numbers the responder does not know.
    pub unknown: Vec<String>,
    /// Answer with another nonce than the one asked with.
    pub wrong_nonce: bool,
    /// Spoil the signature.
    pub bad_signature: bool,
}

fn gtime(t: i64) -> Vec<u8> {
    let (y, mo, d, h, mi, s) = der::unix_to_parts(t);
    der::tlv(der::GENERALIZED_TIME, format!("{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}Z").as_bytes())
}

fn refs(v: &[Vec<u8>]) -> Vec<&[u8]> {
    v.iter().map(|x| x.as_slice()).collect()
}

/// An OCSP response to `req`, signed by `id` (the issuer, or a responder it named).
pub fn ocsp_respond(req: &[u8], id: &Identity, a: &Answer) -> Result<Vec<u8>, String> {
    let tbs = der::parse_one(req)?.expect(der::SEQUENCE)?.reader().expect(der::SEQUENCE)?;
    let mut t = tbs.reader();
    t.optional(der::ctx(0))?;
    t.optional(der::ctx(1))?;
    let mut singles = Vec::new();
    let mut r = t.expect(der::SEQUENCE)?.reader();
    while !r.is_empty() {
        let cid = r.expect(der::SEQUENCE)?.reader().expect(der::SEQUENCE)?;
        let mut cr = cid.reader();
        (cr.next()?, cr.next()?, cr.next()?);
        let serial = super::hex(cr.expect(der::INTEGER)?.uint_bytes()?);
        let status = if a.unknown.contains(&serial) {
            der::tlv(der::ctx_prim(2), &[])
        } else if let Some((t, reason)) = a.revoked.get(&serial) {
            let reason = reason.map(|x| der::tlv(der::ctx(0), &der::tlv(ENUMERATED, &[x as u8]))).unwrap_or_default();
            der::cons(der::ctx(1), &[&gtime(*t), &reason])
        } else {
            der::tlv(der::ctx_prim(0), &[])
        };
        let next = a.next.map(|n| der::tlv(der::ctx(0), &gtime(a.now + n))).unwrap_or_default();
        singles.push(der::seq(&[cid.raw, &status, &gtime(a.now), &next]));
    }
    let me = parse_cert(&id.cert)?;
    let responder = der::tlv(der::ctx(2), &der::octets(&key_id(&me.spki)));
    let ext = match request_nonce(req) {
        Some(n) => {
            let n = if a.wrong_nonce { der::octets(&sha256(&n)[..16]) } else { n };
            der::tlv(der::ctx(1), &der::seq(&[&der::seq(&[&der::oid(OCSP_NONCE), &der::octets(&n)])]))
        }
        None => Vec::new(),
    };
    let data = der::seq(&[&responder, &gtime(a.now), &der::seq(&refs(&singles)), &ext]);
    let mut sig = sign_sha256(&id.key, &data)?;
    if a.bad_signature {
        sig[10] ^= 0x55;
    }
    let certs = der::tlv(der::ctx(0), &der::seq(&[&id.cert]));
    Ok(full_response(&der::seq(&[&data, &der::alg(oids::SHA256_RSA, Some(&der::null())), &der::bit_string(&sig), &certs])))
}

/// A revocation list signed by `id`.
pub fn crl_create(id: &Identity, a: &Answer, number: u64) -> Result<Vec<u8>, String> {
    let me = parse_cert(&id.cert)?;
    let alg = der::alg(oids::SHA256_RSA, Some(&der::null()));
    let mut entries: Vec<_> = a.revoked.iter().collect();
    entries.sort();
    let mut list = Vec::new();
    for (serial, (t, reason)) in entries {
        let bytes: Vec<u8> = (0..serial.len() / 2).filter_map(|k| u8::from_str_radix(serial.get(2 * k..2 * k + 2)?, 16).ok()).collect();
        let ext = reason.map(|x| der::seq(&[&der::seq(&[&der::oid(EXT_CRL_REASON), &der::octets(&der::tlv(ENUMERATED, &[x as u8]))])])).unwrap_or_default();
        list.push(der::seq(&[&der::uint(&bytes), &der::time(*t), &ext]));
    }
    let list = if list.is_empty() { Vec::new() } else { der::seq(&refs(&list)) };
    let aki = der::seq(&[&der::tlv(der::ctx_prim(0), &me.subject_key_id())]);
    let exts = der::seq(&[
        &der::seq(&[&der::oid(EXT_AUTHORITY_KEY), &der::octets(&aki)]),
        &der::seq(&[&der::oid(EXT_CRL_NUMBER), &der::octets(&der::small_int(number))]),
    ]);
    let next = a.next.map(|n| der::time(a.now + n)).unwrap_or_default();
    let tbs = der::seq(&[&der::small_int(1), &alg, me.subject.raw, &der::time(a.now), &next, &list, &der::tlv(der::ctx(0), &exts)]);
    let mut sig = sign_sha256(&id.key, &tbs)?;
    if a.bad_signature {
        sig[10] ^= 0x55;
    }
    Ok(der::seq(&[&tbs, &alg, &der::bit_string(&sig)]))
}

/// Extensions for a certificate that names where its status can be asked.
pub fn source_extensions(s: &Sources, ocsp_signing: bool) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let name = |u: &String| der::tlv(der::ctx_prim(6), u.as_bytes());
    let mut ads: Vec<Vec<u8>> = s.ocsp.iter().map(|u| der::seq(&[&der::oid(AD_OCSP), &name(u)])).collect();
    ads.extend(s.issuers.iter().map(|u| der::seq(&[&der::oid(AD_CA_ISSUERS), &name(u)])));
    if !ads.is_empty() {
        out.push(der::seq(&[&der::oid(EXT_AIA), &der::octets(&der::seq(&refs(&ads)))]));
    }
    if !s.crl.is_empty() {
        let names: Vec<u8> = s.crl.iter().flat_map(name).collect();
        let dp = der::seq(&[&der::tlv(der::ctx(0), &der::tlv(der::ctx(0), &names))]);
        out.push(der::seq(&[&der::oid(EXT_CRL_POINTS), &der::octets(&der::seq(&[&dp]))]));
    }
    if ocsp_signing {
        out.push(der::seq(&[&der::oid(OCSP_NOCHECK), &der::octets(&der::null())]));
    }
    out
}
