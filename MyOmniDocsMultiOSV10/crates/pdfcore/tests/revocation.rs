//! Revocation checks of signature certificates with authorities made here: a root, an issuer, a
//! signer, an OCSP responder and a time-stamp authority. The "network" is the test itself, which
//! answers what `needs` names the way a responder would, rightly and wrongly.
mod common;
use common::*;
use serde_json::{json, Value};
use std::sync::{Mutex, MutexGuard};

const T0: i64 = 1_766_100_000;
const DAY: i64 = 86_400;
const OCSP: &str = "http://ocsp.example.test/";
const CRL: &str = "http://crl.example.test/issuer.crl";
const ROOT_CRL: &str = "http://crl.example.test/root.crl";

/// What was fetched is remembered for the whole process, so these tests run one at a time.
static TURN: Mutex<()> = Mutex::new(());

fn turn() -> MutexGuard<'static, ()> {
    let g = TURN.lock().unwrap_or_else(|e| e.into_inner());
    call("pdf.revocationClear", json!({}));
    g
}

struct Authorities {
    root: Value,
    issuer: Value,
    signer: Value,
    responder: Value,
    tsa: Value,
}

fn make(name: &str, by: Option<&Value>, extra: Value) -> Value {
    let mut a = json!({ "name": name, "password": "pw", "days": 3650, "seed": b64(name.as_bytes()), "time": T0 - 100 * DAY });
    if let Some(i) = by {
        a["issuerP12"] = i["p12"].clone();
        a["issuerPassword"] = json!("pw");
    }
    for (k, v) in extra.as_object().unwrap() {
        a[k] = v.clone();
    }
    call("pdf.certCreate", a)
}

/// Keys take a while to make, so all tests share one set.
fn authorities() -> &'static Authorities {
    static SET: std::sync::OnceLock<Authorities> = std::sync::OnceLock::new();
    SET.get_or_init(|| {
        let root = make("Test Root", None, json!({ "authority": true }));
        let issuer = make("Test Issuer", Some(&root), json!({ "authority": true, "crlUrls": [ROOT_CRL] }));
        let signer = make("Kim Signer", Some(&issuer), json!({ "ocspUrls": [OCSP], "crlUrls": [CRL] }));
        let responder = make("Test Responder", Some(&issuer), json!({ "ocspSigning": true }));
        let tsa = make("Test Clock", Some(&root), json!({ "crlUrls": [ROOT_CRL] }));
        Authorities { root, issuer, signer, responder, tsa }
    })
}

fn serial(c: &Value) -> Value {
    c["info"]["serial"].clone()
}

/// A signed document; with `stamp`, a time stamp of that moment, fetched the way the web page does.
fn signed(a: &Authorities, stamp: Option<i64>) -> u32 {
    let (id, _) = open(&sample(2, false));
    let mut args = json!({ "id": id, "p12": a.signer["p12"], "password": "pw", "page": 0, "rect": [300, 600, 220, 70], "time": T0, "seed": b64(b"s") });
    if let Some(t) = stamp {
        args["timestampAsk"] = json!(true);
        let asked = call("pdf.sign", args.clone());
        args["timestampAsk"] = json!(false);
        args["timestampReply"] = call("pdf.timestampReply", json!({ "request": asked["timestampRequest"], "p12": a.tsa["p12"], "password": "pw", "time": t }));
    }
    let doc = call("pdf.sign", args);
    assert_eq!(doc["signatures"], 1, "{doc}");
    id
}

fn check_at(id: u32, a: &Authorities, now: i64, network: bool) -> Value {
    call("pdf.signatures", json!({ "id": id, "trusted": [a.root["cert"]], "time": now, "network": network, "seed": b64(b"nonce") }))[0].clone()
}

fn needs(s: &Value) -> Vec<Value> {
    let mut v = s["revocation"]["needs"].as_array().cloned().unwrap_or_default();
    v.extend(s["timestamp"]["revocation"]["needs"].as_array().cloned().unwrap_or_default());
    v
}

/// Checks, answers what is asked with `respond` and checks again, until nothing more is asked.
fn check_online(id: u32, a: &Authorities, now: i64, respond: &dyn Fn(&Value) -> Result<Value, String>) -> (Value, Vec<String>) {
    let mut asked = Vec::new();
    for _ in 0..8 {
        let s = check_at(id, a, now, true);
        let list = needs(&s);
        if list.is_empty() {
            return (s, asked);
        }
        for n in list {
            let mut back = n.clone();
            asked.push(format!("{} {}", n["kind"].as_str().unwrap(), n["url"].as_str().unwrap()));
            match respond(&n) {
                Ok(d) => back["data"] = d,
                Err(e) => back["error"] = json!(e),
            }
            back["time"] = json!(now);
            call("pdf.revocationAdd", back);
        }
    }
    panic!("never satisfied: {asked:?}");
}

/// An honest network: the responder answers with `ocsp` (more fields for `pdf.ocspReply`), lists are fresh.
fn network<'a>(a: &'a Authorities, now: i64, ocsp: Value, crl: Value) -> impl Fn(&Value) -> Result<Value, String> + 'a {
    move |n: &Value| {
        let with = |base: Value, more: &Value| {
            let mut b = base;
            for (k, v) in more.as_object().unwrap() {
                b[k] = v.clone();
            }
            b
        };
        Ok(match n["url"].as_str().unwrap() {
            OCSP => call("pdf.ocspReply", with(json!({ "request": n["request"], "p12": a.responder["p12"], "password": "pw", "time": now }), &ocsp)),
            CRL => call("pdf.crlCreate", with(json!({ "p12": a.issuer["p12"], "password": "pw", "time": now }), &crl)),
            ROOT_CRL => call("pdf.crlCreate", json!({ "p12": a.root["p12"], "password": "pw", "time": now })),
            u => return Err(format!("no such host: {u}")),
        })
    }
}

fn cert<'a>(s: &'a Value, role: &str) -> &'a Value {
    s["revocation"]["certs"].as_array().unwrap().iter().find(|c| c["role"] == role).unwrap_or_else(|| panic!("no {role} in {s}"))
}

fn codes(c: &Value) -> Vec<String> {
    c["problems"].as_array().unwrap().iter().map(|p| p["code"].as_str().unwrap().to_string()).collect()
}

#[test]
fn good_answers_and_the_cache() {
    let _t = turn();
    let a = authorities();
    let id = signed(a, None);
    // Without the network nothing is known, and it says so.
    let s = check_at(id, a, T0 + 60, false);
    assert_eq!(s["trusted"], true, "{s}");
    assert_eq!(s["revocation"]["status"], "unknown", "{s}");
    assert_eq!(codes(cert(&s, "signer")), ["networkOff"]);
    assert!(needs(&s).is_empty());

    let (s, asked) = check_online(id, a, T0 + 60, &network(a, T0 + 60, json!({}), json!({})));
    assert_eq!(s["revocation"]["status"], "good", "{s}");
    let c = cert(&s, "signer");
    assert_eq!((c["kind"].as_str(), c["origin"].as_str(), c["by"].as_str()), (Some("ocsp"), Some("network"), Some("Test Responder")), "{c}");
    assert_eq!(cert(&s, "issuer")["kind"], "crl");
    // The revocation list of the signer is not asked for once OCSP answered.
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert!(!asked.iter().any(|x| x.contains(CRL)));
    // The answers are remembered: nothing is asked again, also without the network …
    assert!(needs(&check_at(id, a, T0 + 3600, true)).is_empty());
    assert_eq!(check_at(id, a, T0 + 3600, false)["revocation"]["status"], "good");
    // … until they are out of date.
    let late = check_at(id, a, T0 + 30 * DAY, false);
    assert_eq!(late["revocation"]["status"], "unknown");
    assert!(codes(cert(&late, "signer")).contains(&"expired".to_string()), "{late}");
    assert_eq!(needs(&check_at(id, a, T0 + 30 * DAY, true)).len(), 2);
}

#[test]
fn revoked_certificates() {
    let _t = turn();
    let a = authorities();
    let now = T0 + 10 * DAY;
    let revoked = json!({ "revoked": [{ "serial": serial(&a.signer), "time": T0 + 5 * DAY, "reason": 1 }] });
    // No time stamp: the time of signing is only claimed, so the signature falls.
    let id = signed(a, None);
    let (s, _) = check_online(id, a, now, &network(a, now, revoked.clone(), json!({})));
    assert_eq!(s["revocation"]["status"], "revoked", "{s}");
    assert_eq!(s["trusted"], false);
    assert_eq!(s["valid"], true);
    let c = cert(&s, "signer");
    assert_eq!(c["reason"], "keyCompromise");
    assert!(c["revokedAt"].as_str().unwrap().starts_with("2025-12-23"), "{c}");

    // Time stamped before the revocation: the signature stands.
    call("pdf.revocationClear", json!({}));
    let id = signed(a, Some(T0 + 30));
    let (s, _) = check_online(id, a, now, &network(a, now, revoked, json!({})));
    assert_eq!(s["timestamp"]["trusted"], true, "{s}");
    assert_eq!(s["revocation"]["status"], "revokedLater", "{s}");
    assert_eq!(s["trusted"], true);

    // Revoked before the stamped time.
    call("pdf.revocationClear", json!({}));
    let early = json!({ "revoked": [{ "serial": serial(&a.signer), "time": T0 - DAY, "reason": 4 }] });
    let (s, _) = check_online(id, a, now, &network(a, now, early.clone(), json!({})));
    assert_eq!(s["revocation"]["status"], "revoked", "{s}");

    // The same from a revocation list when the responder cannot be reached.
    call("pdf.revocationClear", json!({}));
    let lists = network(a, now, json!({}), early);
    let (s, asked) = check_online(id, a, now, &|n| if n["kind"] == "ocsp" { Err("no route".into()) } else { lists(n) });
    assert_eq!(s["revocation"]["status"], "revoked", "{s}");
    assert_eq!(cert(&s, "signer")["kind"], "crl");
    assert!(asked.iter().any(|x| x.contains(CRL)));
}

#[test]
fn wrong_answers_prove_nothing() {
    let _t = turn();
    let a = authorities();
    let id = signed(a, None);
    let now = T0 + DAY;
    let none = |n: &Value| -> Result<Value, String> { Err(format!("{} cannot be reached", n["url"])) };
    let honest = network(a, now, json!({}), json!({}));
    let run = |bad: &dyn Fn(&Value) -> Result<Value, String>| {
        call("pdf.revocationClear", json!({}));
        // Only the signer's answers are bad; the issuer's list is in order.
        let (s, _) = check_online(id, a, now, &|n| if n["url"] == ROOT_CRL { honest(n) } else { bad(n) });
        assert_eq!(s["revocation"]["status"], "unknown", "{s}");
        assert_eq!(cert(&s, "issuer")["status"], "good");
        codes(cert(&s, "signer"))
    };
    assert_eq!(run(&none), ["network", "network"]);
    let spoiled = network(a, now, json!({ "badSignature": true }), json!({ "badSignature": true }));
    assert_eq!(run(&spoiled), ["badSignature", "badSignature"]);
    let replayed = network(a, now, json!({ "wrongNonce": true }), json!({ "badSignature": true }));
    assert_eq!(run(&replayed), ["badNonce", "badSignature"]);
    let old = network(a, now - 90 * DAY, json!({}), json!({}));
    assert_eq!(run(&old), ["expired"]);
    let future = network(a, now + 5 * DAY, json!({}), json!({}));
    assert_eq!(run(&future), ["notYetValid", "notYetValid"]);
    let shrug = network(a, now, json!({ "unknown": [serial(&a.signer)] }), json!({ "badSignature": true }));
    let mut got = run(&shrug);
    got.sort();
    assert_eq!(got, ["badSignature", "unknownCert"]);
    let garbage = |_: &Value| -> Result<Value, String> { Ok(json!(b64(b"<html>Not found</html>"))) };
    assert_eq!(run(&garbage), ["malformed", "network"]);
    // Signed by somebody the issuer did not name: the signer itself, another authority, a plain certificate.
    for who in [&a.signer, &a.root, &a.tsa] {
        let liar = |n: &Value| -> Result<Value, String> {
            if n["kind"] == "ocsp" { Ok(call("pdf.ocspReply", json!({ "request": n["request"], "p12": who["p12"], "password": "pw", "time": now }))) } else { none(n) }
        };
        let got = run(&liar);
        assert!(got.iter().any(|c| c == "wrongResponder" || c == "notAllowedToAnswer"), "{got:?}");
    }
    // A list signed by another authority.
    let other = |n: &Value| -> Result<Value, String> {
        if n["kind"] == "crl" { Ok(call("pdf.crlCreate", json!({ "p12": a.root["p12"], "password": "pw", "time": now }))) } else { none(n) }
    };
    assert_eq!(run(&other), ["network", "wrongCert"]);
}

#[test]
fn nobody_is_asked_about_a_stranger() {
    let _t = turn();
    let a = authorities();
    let id = signed(a, None);
    let s = call("pdf.signatures", json!({ "id": id, "time": T0 + 60, "network": true }))[0].clone();
    assert_eq!(s["trusted"], false);
    assert_eq!(s["revocation"]["status"], "unknown");
    assert!(needs(&s).is_empty(), "{s}");
    assert!(codes(cert(&s, "signer")).contains(&"untrusted".to_string()), "{s}");
}

#[test]
fn validation_data_kept_in_the_file() {
    let _t = turn();
    let a = authorities();
    let id = signed(a, Some(T0 + 30));
    let now = T0 + 60;
    let plain = unb64(&call("pdf.bytes", json!({ "id": id })));
    let args = |t: i64| json!({ "id": id, "trusted": [a.root["cert"]], "time": t });
    // Nothing known yet: nothing to keep.
    assert_eq!(call("pdf.ltvAdd", args(now))["added"], 0);
    check_online(id, a, now, &network(a, now, json!({}), json!({})));
    let r = call("pdf.ltvAdd", args(now));
    assert!(r["added"].as_u64().unwrap() >= 3, "{r}");
    assert_eq!(call("pdf.ltvAdd", args(now))["added"], 0, "a second time adds nothing");
    let kept = unb64(&call("pdf.bytes", json!({ "id": id })));
    assert!(kept.starts_with(&plain), "not an incremental update");
    for word in ["/VRI", "/OCSPs", "/CRLs", "/Certs"] {
        assert!(kept.windows(word.len()).any(|w| w == word.as_bytes()), "no {word}");
    }

    // Years later, with nothing in the cache and no network: the file proves it alone.
    call("pdf.revocationClear", json!({}));
    let (id2, doc) = open(&kept);
    assert_eq!(doc["pages"].as_array().unwrap().len(), 2);
    let s = check_at(id2, a, T0 + 700 * DAY, false);
    assert_eq!(s["revocation"]["status"], "good", "{s}");
    assert_eq!(s["revocation"]["embedded"], true);
    assert_eq!(cert(&s, "signer")["origin"], "document");
    // The addition is not taken for a change of the document; a real change is.
    assert_eq!(s["modifiedAfter"], false, "{s}");
    call("pdf.edit", json!({ "id": id2, "ops": [{ "op": "addAnnot", "annot": { "page": 0, "type": "text", "rect": [10, 10, 20, 20], "contents": "later" } }] }));
    let s = check_at(id2, a, T0 + 700 * DAY, false);
    assert_eq!((s["valid"].as_bool(), s["modifiedAfter"].as_bool()), (Some(true), Some(true)), "{s}");

    // Without a time stamp the same data does not prove when the signature was made.
    let id3 = signed(a, None);
    check_online(id3, a, now, &network(a, now, json!({}), json!({})));
    call("pdf.ltvAdd", json!({ "id": id3, "trusted": [a.root["cert"]], "time": now }));
    call("pdf.revocationClear", json!({}));
    let s = check_at(id3, a, T0 + 700 * DAY, false);
    assert_eq!(s["revocation"]["status"], "unknown", "{s}");
    assert!(codes(cert(&s, "signer")).contains(&"expired".to_string()));
}

/// A revoked time-stamp authority proves no time.
#[test]
fn revoked_time_stamp_authority() {
    let _t = turn();
    let a = authorities();
    let id = signed(a, Some(T0 + 30));
    let now = T0 + 10 * DAY;
    let honest = network(a, now, json!({ "revoked": [{ "serial": serial(&a.signer), "time": T0 + 5 * DAY }] }), json!({}));
    let (s, _) = check_online(id, a, now, &|n| {
        if n["url"] == ROOT_CRL {
            return Ok(call("pdf.crlCreate", json!({ "p12": a.root["p12"], "password": "pw", "time": now, "revoked": [{ "serial": serial(&a.tsa), "time": T0 - DAY, "reason": 1 }] })));
        }
        honest(n)
    });
    assert_eq!(s["timestamp"]["trusted"], false, "{s}");
    assert_eq!(s["timestamp"]["revocation"]["status"], "revoked");
    assert_eq!(s["revocation"]["status"], "revoked", "{s}");
}

/// A signer's certificate that does not bring its issuer along: the issuer is fetched from the
/// address in the certificate.
#[test]
fn missing_issuer_is_fetched() {
    let _t = turn();
    let a = authorities();
    const AT: &str = "http://ca.example.test/issuer.cer";
    let signer = make("Lee Signer", Some(&a.issuer), json!({ "issuerUrls": [AT], "ocspUrls": [OCSP], "leaveOutChain": true }));
    let (id, _) = open(&sample(1, false));
    call("pdf.sign", json!({ "id": id, "p12": signer["p12"], "password": "pw", "page": 0, "time": T0, "seed": b64(b"s") }));
    assert_eq!(check_at(id, a, T0 + 60, true)["trusted"], false);
    let honest = network(a, T0 + 60, json!({}), json!({}));
    let (s, asked) = check_online(id, a, T0 + 60, &|n| if n["url"] == AT { Ok(a.issuer["cert"].clone()) } else { honest(n) });
    assert_eq!(asked[0], format!("issuer {AT}"));
    assert_eq!(s["trusted"], true, "{s}");
    assert_eq!(s["revocation"]["status"], "good", "{s}");
}

/// A signed file must stand on its own cross-references, not on a reader's repair: the page tree its
/// catalog names is in the file.
#[test]
fn signed_file_names_a_page_tree_that_exists() {
    let _t = turn();
    let a = authorities();
    let id = signed(a, None);
    let data = unb64(&call("pdf.bytes", json!({ "id": id })));
    let text = String::from_utf8_lossy(&data).into_owned();
    let at = text.rfind("/Catalog").unwrap();
    let (from, to) = (text[..at].rfind(" 0 obj").unwrap(), at + text[at..].find("endobj").unwrap());
    let cat = &text[from..to];
    let pages: String = cat[cat.find("/Pages").unwrap() + 6..].trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    assert!(text.contains(&format!("\n{pages} 0 obj")), "page tree {pages} is missing");
    let (_, doc) = open(&data);
    assert_eq!(doc["pages"].as_array().unwrap().len(), 2);
    assert_eq!(doc["outline"][0]["page"], 0, "{doc}");
}

/// Answers made by another program (an authority with an elliptic-curve key, its OCSP responder and
/// its revocation list), one certificate good and one revoked.
#[test]
fn answers_of_another_implementation() {
    let _t = turn();
    let file = |n: &str| std::fs::read(format!("{}/tests/fixtures/revocation/{n}", env!("CARGO_MANIFEST_DIR"))).unwrap();
    const MADE: i64 = 1_797_645_515;
    let now = MADE + 3600;
    for (name, want, kinds) in [("leaf", "good", ["ocsp", "crl"]), ("gone", "revoked", ["ocsp", "crl"])] {
        for kind in kinds {
            call("pdf.revocationClear", json!({}));
            let (id, _) = open(&sample(1, false));
            call("pdf.sign", json!({ "id": id, "p12": b64(&file(&format!("{name}.p12"))), "password": "pw", "page": 0, "time": MADE, "seed": b64(b"s") }));
            let look = || call("pdf.signatures", json!({ "id": id, "trusted": [b64(&file("root.der"))], "time": now, "network": true }))[0].clone();
            let mut s = look();
            assert_eq!(s["trusted"], true, "{s}");
            for n in needs(&s) {
                if let Ok(dir) = std::env::var("REQUESTS_OUT") {
                    std::fs::write(format!("{dir}/{name}.ours.req"), unb64(&n["request"])).unwrap();
                }
                let mut back = n.clone();
                back["error"] = json!("not reached");
                if kind == "ocsp" {
                    back["data"] = json!(b64(&file(&format!("{name}.ocsp"))));
                    back["request"] = Value::Null;
                }
                back["time"] = json!(now);
                call("pdf.revocationAdd", back);
                s = look();
            }
            for n in needs(&s) {
                assert_eq!(n["kind"], "crl");
                call("pdf.revocationAdd", json!({ "kind": "crl", "url": n["url"], "about": n["about"], "data": b64(&file("root.crl")), "time": now }));
                s = look();
            }
            assert_eq!(s["revocation"]["status"], want, "{s}");
            assert_eq!(cert(&s, "signer")["kind"], kind, "{s}");
            if want == "revoked" {
                assert_eq!(cert(&s, "signer")["reason"], "superseded");
            }
        }
    }
}
