//! Whether the certificates behind a signature were revoked.
//!
//! Evidence (OCSP responses, revocation lists) comes from the signature itself, from the document's
//! security store, and from what the host fetched. The core never reaches the network: checking a
//! signature returns the addresses it would like to ask (`needs`); the page or the desktop fetches
//! them, hands the bytes back with `pdf.revocationAdd`, and asks again. Every answer is verified each
//! time it is used, and without a valid answer the result is "unknown", never "good".

use crate::crypto::revocation::{self as rv, Kind, Problem, State, Verdict, SKEW};
use crate::crypto::{self, der};
use base64::Engine as _;
use serde_json::{json, Value};
use std::sync::Mutex;

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

/// Seconds an address that failed, or answered with something useless, is left alone.
const RETRY: i64 = 60;
const MAX_ITEMS: usize = 256;

/// Something fetched: an answer, or the reason there is none.
#[derive(Clone)]
struct Item {
    kind: String,
    url: String,
    /// The certificate it was asked for (hash, hex).
    about: String,
    nonce: Option<Vec<u8>>,
    data: Result<Vec<u8>, String>,
    at: i64,
}

static CACHE: Mutex<Vec<Item>> = Mutex::new(Vec::new());

fn cache() -> Vec<Item> {
    CACHE.lock().map(|c| c.clone()).unwrap_or_default()
}

fn about(cert: &[u8]) -> String {
    crypto::sha256(cert).iter().take(12).map(|b| format!("{b:02x}")).collect()
}

/// `pdf.revocationAdd { kind, url, about, request?, data? | error?, time? }`: an answer to one of the
/// `needs` (the same object with the bytes, base64, or an error message added).
pub fn add(v: &Value) -> Result<Value, String> {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let bytes = |k: &str| v.get(k).and_then(|x| x.as_str()).map(|t| b64().decode(t.trim()).map_err(|e| format!("{k}: {e}"))).transpose();
    let kind = s("kind");
    let mut data = match bytes("data")? {
        Some(d) if !d.is_empty() => Ok(d),
        Some(_) => Err("empty answer".to_string()),
        None => Err(s("error")),
    };
    if kind == "crl" {
        data = data.and_then(|d| rv::crl_der(&d).ok_or_else(|| "not a revocation list".to_string()));
    }
    let ok = data.is_ok();
    let item = Item { nonce: bytes("request")?.as_deref().and_then(rv::request_nonce), kind, url: s("url"), about: s("about"), data, at: crate::sign::now(v) };
    let mut c = CACHE.lock().map_err(|_| "cache poisoned")?;
    c.retain(|i| !(i.kind == item.kind && i.url == item.url && (i.kind == "crl" || i.about == item.about)));
    if c.len() >= MAX_ITEMS {
        c.remove(0);
    }
    c.push(item);
    Ok(json!({ "ok": ok }))
}

/// `pdf.revocationClear`: forget everything fetched.
pub fn clear() -> Value {
    if let Ok(mut c) = CACHE.lock() {
        c.clear();
    }
    Value::Null
}

/// Issuers' certificates fetched so far.
pub fn fetched_issuers() -> Vec<Vec<u8>> {
    let files = cache().into_iter().filter(|i| i.kind == "issuer").filter_map(|i| i.data.ok());
    files.flat_map(|d| crypto::certs_from_file(&d).unwrap_or_default()).collect()
}

/// What a signature check may use.
pub struct Context<'a> {
    pub now: i64,
    /// The page may fetch (`needs` are only worked out then).
    pub network: bool,
    pub seed: &'a [u8],
}

/// A piece of evidence and where it came from.
pub struct Piece {
    pub origin: &'static str,
    pub kind: Kind,
    pub data: Vec<u8>,
}

/// Evidence kept in a signature or a document, as pieces.
pub fn pieces(origin: &'static str, e: &rv::Embedded) -> Vec<Piece> {
    let mut out: Vec<Piece> = e.ocsp.iter().map(|d| Piece { origin, kind: Kind::Ocsp, data: d.clone() }).collect();
    out.extend(e.crl.iter().map(|d| Piece { origin, kind: Kind::Crl, data: d.clone() }));
    out
}

/// The result for one certificate.
pub struct CertStatus {
    pub status: &'static str,
    verdict: Option<(Verdict, &'static str)>,
    problems: Vec<(Problem, String)>,
    /// The answer the result rests on, for keeping in the document.
    pub evidence: Option<(Kind, Vec<u8>)>,
    cert: Vec<u8>,
}

/// Whether an answer still says something: it is current, or it was when the signature was made and
/// a time stamp proves when that was.
fn counts(v: &Verdict, proven: Option<i64>, now: i64) -> bool {
    v.current(now) || proven.is_some_and(|p| v.current(p) || (v.this_update >= p - SKEW && v.this_update <= now + SKEW))
}

/// Weighs the evidence for one certificate. `proven` is the time of signing a time stamp proves.
fn evaluate(cert: &[u8], issuer: &[u8], local: &[Piece], items: &[Item], proven: Option<i64>, now: i64) -> CertStatus {
    let mut out = CertStatus { status: "unknown", verdict: None, problems: Vec::new(), evidence: None, cert: cert.to_vec() };
    let urls = rv::sources(cert);
    let me = about(cert);
    // (verdict, origin, kind, bytes, url)
    let mut found: Vec<(Verdict, &'static str, Vec<u8>)> = Vec::new();
    for p in local {
        let r = match p.kind {
            Kind::Ocsp => rv::check_ocsp(&p.data, cert, issuer, None, now),
            Kind::Crl => rv::check_crl(&p.data, cert, issuer, now),
        };
        match r {
            Ok(v) => found.push((v, p.origin, p.data.clone())),
            // Evidence about other certificates lies beside it; that is no fault.
            Err(e) if matches!(e.code, "wrongCert" | "wrongResponder") => {}
            Err(e) => out.problems.push((e, String::new())),
        }
    }
    for i in items {
        let mine = match i.kind.as_str() {
            "ocsp" => i.about == me,
            "crl" => urls.crl.contains(&i.url),
            _ => false,
        };
        if !mine {
            continue;
        }
        match &i.data {
            Err(e) => out.problems.push((Problem::new("network", e.clone()), i.url.clone())),
            Ok(d) => {
                let r = if i.kind == "ocsp" { rv::check_ocsp(d, cert, issuer, i.nonce.as_deref(), now) } else { rv::check_crl(d, cert, issuer, now) };
                match r {
                    Ok(v) => found.push((v, "network", d.clone())),
                    Err(e) => out.problems.push((e, i.url.clone())),
                }
            }
        }
    }
    // A delegated responder whose own certificate a revocation list names is not believed.
    let lists: Vec<&[u8]> = local.iter().filter(|p| p.kind == Kind::Crl).map(|p| p.data.as_slice()).chain(items.iter().filter(|i| i.kind == "crl").filter_map(|i| i.data.as_deref().ok())).collect();
    found.retain(|(v, _, _)| {
        let Some(r) = v.responder.as_ref().filter(|_| !v.no_check) else { return true };
        let bad = lists.iter().any(|l| matches!(rv::check_crl(l, r, issuer, now), Ok(Verdict { state: State::Revoked(..), .. })));
        if bad {
            out.problems.push((Problem::new("responderRevoked", v.by.clone()), String::new()));
        }
        !bad
    });
    // The newest answer first. Revocation is for good (apart from a hold, reason 6), so it counts
    // however old the answer is.
    found.sort_by_key(|f| std::cmp::Reverse(f.0.this_update));
    let newest_good = found.iter().find(|f| f.0.state == State::Good && counts(&f.0, proven, now)).map(|f| f.0.this_update);
    let revoked = found.iter().find(|f| match f.0.state {
        State::Revoked(_, Some(6)) => newest_good.is_none_or(|g| f.0.this_update > g),
        State::Revoked(_, Some(8)) => false,
        State::Revoked(..) => true,
        _ => false,
    });
    let chosen = revoked.or_else(|| found.iter().find(|f| f.0.state == State::Good && counts(&f.0, proven, now)));
    if let Some((v, origin, data)) = chosen {
        out.status = match v.state {
            State::Revoked(t, _) if proven.is_some_and(|p| p < t) => "revokedLater",
            State::Revoked(..) => "revoked",
            _ => "good",
        };
        out.verdict = Some((v.clone(), origin));
        out.evidence = Some((v.kind, data.clone()));
        // What went wrong elsewhere no longer matters once there is a valid answer.
        out.problems.clear();
        return out;
    }
    for (v, _, _) in &found {
        let p = match v.state {
            State::Unknown => Problem::new("unknownCert", v.by.clone()),
            _ => Problem::new("expired", der::iso(v.until())),
        };
        if !out.problems.iter().any(|q| q.0 == p) {
            out.problems.push((p, String::new()));
        }
    }
    if urls.ocsp.is_empty() && urls.crl.is_empty() && found.is_empty() {
        out.problems.push((Problem::new("noSource", ""), String::new()));
    }
    out
}

const REASONS: [&str; 11] = ["unspecified", "keyCompromise", "caCompromise", "affiliationChanged", "superseded", "cessationOfOperation", "certificateHold", "", "removeFromCRL", "privilegeWithdrawn", "aaCompromise"];

impl CertStatus {
    fn json(&self, role: &str) -> Value {
        let info = crypto::cert_info(&self.cert).unwrap_or_default();
        let problems: Vec<Value> = self.problems.iter().map(|(p, url)| json!({ "code": p.code, "detail": p.detail, "url": url })).collect();
        let mut j = json!({ "subject": info.subject, "serial": info.serial, "role": role, "status": self.status, "problems": problems });
        if let Some((v, origin)) = &self.verdict {
            j["kind"] = json!(if v.kind == Kind::Ocsp { "ocsp" } else { "crl" });
            j["origin"] = json!(origin);
            j["by"] = json!(v.by);
            j["thisUpdate"] = json!(der::iso(v.this_update));
            j["nextUpdate"] = json!(v.next_update.map(der::iso));
            if let State::Revoked(t, reason) = v.state {
                j["revokedAt"] = json!(der::iso(t));
                j["reason"] = json!(reason.and_then(|r| REASONS.get(r as usize)).filter(|r| !r.is_empty()));
            }
        }
        j
    }
}

/// The result for a path of certificates.
#[derive(Default)]
pub struct PathStatus {
    pub status: &'static str,
    pub certs: Vec<Value>,
    pub needs: Vec<Value>,
    pub evidence: Vec<(Kind, Vec<u8>)>,
    /// Every answer the result rests on lies in the file.
    pub embedded: bool,
}

/// Checks each certificate of `chain` (the signer's first) apart from the trusted one at its end.
pub fn path(chain: &crypto::ChainCheck, local: &[Piece], proven: Option<i64>, cx: &Context, role: [&str; 2]) -> PathStatus {
    let items = cache();
    let mut out = PathStatus { status: "none", embedded: true, ..Default::default() };
    let recent = |kind: &str, url: &str, me: &str| items.iter().any(|i| i.kind == kind && i.url == url && (kind == "crl" || i.about == me) && (cx.now - i.at).abs() < RETRY);
    let mut worst = 0;
    for (k, w) in chain.ders.windows(2).enumerate() {
        let (cert, issuer) = (&w[0], &w[1]);
        let mut s = evaluate(cert, issuer, local, &items, proven, cx.now);
        if s.status == "unknown" {
            let urls = rv::sources(cert);
            let me = about(cert);
            if !urls.ocsp.is_empty() || !urls.crl.is_empty() {
                if !chain.trusted {
                    // A certificate nobody vouches for could name any address: none is asked.
                    s.problems.push((Problem::new("untrusted", ""), String::new()));
                } else if !cx.network {
                    s.problems.push((Problem::new("networkOff", ""), String::new()));
                } else if let Some(u) = urls.ocsp.iter().find(|u| !recent("ocsp", u, &me)) {
                    let nonce = &crypto::sha256(&[cx.seed, me.as_bytes(), &cx.now.to_le_bytes()].concat())[..16];
                    if let Ok(req) = rv::ocsp_request(cert, issuer, nonce) {
                        out.needs.push(json!({ "kind": "ocsp", "url": u, "about": me, "request": b64().encode(req) }));
                    }
                } else if let Some(u) = urls.crl.iter().find(|u| !recent("crl", u, &me)) {
                    out.needs.push(json!({ "kind": "crl", "url": u, "about": me }));
                }
            }
        }
        worst = worst.max(match s.status {
            "good" => 1,
            "revokedLater" => 2,
            "unknown" => 3,
            _ => 4,
        });
        out.embedded &= s.verdict.as_ref().is_some_and(|v| v.1 != "network");
        out.evidence.extend(s.evidence.clone());
        out.certs.push(s.json(role[k.min(1)]));
    }
    out.status = ["none", "good", "revokedLater", "unknown", "revoked"][worst];
    // The path breaks off: the last certificate may say where its issuer's can be had.
    if let Some(last) = chain.ders.last().filter(|_| !chain.trusted) {
        let self_issued = crypto::cert_info(last).is_ok_and(|i| i.self_signed);
        if !self_issued {
            let me = about(last);
            out.status = if out.status == "revoked" { "revoked" } else { "unknown" };
            out.embedded = false;
            if cx.network {
                if let Some(u) = rv::sources(last).issuers.iter().find(|u| !recent("issuer", u, &me)) {
                    out.needs.push(json!({ "kind": "issuer", "url": u, "about": me }));
                }
            }
        }
    }
    if chain.ders.len() < 2 {
        out.embedded = false;
    }
    out
}

impl PathStatus {
    pub fn json(&self) -> Value {
        json!({ "status": self.status, "certs": self.certs, "needs": self.needs, "embedded": self.embedded })
    }
}

/// How a small authority answers: the fields shared by `pdf.ocspReply` and `pdf.crlCreate`.
fn answer_of(v: &Value) -> rv::Answer {
    let flag = |k: &str| v.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
    let revoked = v.get("revoked").and_then(|x| x.as_array()).map(|a| {
        a.iter()
            .filter_map(|r| Some((r.get("serial")?.as_str()?.to_uppercase(), (r.get("time")?.as_f64()? as i64, r.get("reason").and_then(|x| x.as_u64())))))
            .collect()
    });
    rv::Answer {
        now: crate::sign::now(v),
        next: match v.get("next") {
            Some(Value::Null) => None,
            Some(n) => n.as_i64(),
            None => Some(7 * 86_400),
        },
        revoked: revoked.unwrap_or_default(),
        unknown: v.get("unknown").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).map(|s| s.to_uppercase()).collect()).unwrap_or_default(),
        wrong_nonce: flag("wrongNonce"),
        bad_signature: flag("badSignature"),
    }
}

fn identity(v: &Value) -> Result<crypto::Identity, String> {
    let p12 = v.get("p12").and_then(|x| x.as_str()).ok_or("p12 missing")?;
    crypto::p12_read(&b64().decode(p12).map_err(|e| format!("p12: {e}"))?, v.get("password").and_then(|x| x.as_str()).unwrap_or(""))
}

/// `pdf.ocspReply { request, p12, password, time?, next?, revoked?, unknown?, … }`: answers an OCSP
/// request with a certificate of one's own (an authority run by the user, or used in tests).
pub fn ocsp_reply(v: &Value) -> Result<Value, String> {
    let req = b64().decode(v.get("request").and_then(|x| x.as_str()).ok_or("request missing")?).map_err(|e| format!("request: {e}"))?;
    Ok(json!(b64().encode(rv::ocsp_respond(&req, &identity(v)?, &answer_of(v))?)))
}

/// `pdf.crlCreate { p12, password, time?, next?, revoked?, number? }`: a certificate revocation list.
pub fn crl_create(v: &Value) -> Result<Value, String> {
    Ok(json!(b64().encode(rv::crl_create(&identity(v)?, &answer_of(v), v.get("number").and_then(|x| x.as_u64()).unwrap_or(1))?)))
}
