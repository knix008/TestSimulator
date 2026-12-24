//! What public services know about one file (by its hash), name or address. Only on request, and only
//! what was typed is sent: never a file, never where it was found.
use crate::error::{err, Error, Result};
use crate::http::service;
use serde_json::{json, Value};
use std::net::IpAddr;

/// Id, name, address, how the key is sent (empty: takes none), whether it works without one, what it knows.
pub struct Service { pub id: &'static str, pub name: &'static str, pub base: &'static str, pub key: &'static str, pub free: bool, pub kinds: &'static [&'static str] }
pub const SERVICES: &[Service] = &[
    Service { id: "hashlookup", name: "CIRCL hashlookup", base: "https://hashlookup.circl.lu", key: "", free: true, kinds: &["hash"] },
    Service { id: "internetdb", name: "Shodan InternetDB", base: "https://internetdb.shodan.io", key: "", free: true, kinds: &["ip"] },
    Service { id: "otx", name: "LevelBlue OTX", base: "https://otx.alienvault.com", key: "X-OTX-API-KEY", free: true, kinds: &["hash", "domain", "ip"] },
    Service { id: "virustotal", name: "VirusTotal", base: "https://www.virustotal.com", key: "x-apikey", free: false, kinds: &["hash", "domain", "ip"] },
];
/// The name a service's key has in the vault.
pub fn key_name(id: &str) -> Option<String> {
    SERVICES.iter().find(|s| s.id == id && !s.key.is_empty()).map(|s| format!("intel-{}", s.id))
}

/// hash, domain or ip, and the value as the services want it. Nothing of a private network is asked about.
pub fn read(text: &str) -> Result<(&'static str, String)> {
    let t = text.trim().to_lowercase().replace("[.]", ".").replace("hxxp", "http");
    if matches!(t.len(), 32 | 40 | 64) && t.bytes().all(|b| b.is_ascii_hexdigit()) { return Ok(("hash", t)) }
    let host = t.split_once("://").map_or(t.as_str(), |x| x.1).split(['/', '?', '#']).next().unwrap_or("");
    let bare = host.trim_matches(['[', ']']);
    let ip = bare.parse::<IpAddr>().ok().or_else(|| host.parse::<std::net::SocketAddr>().ok().map(|a| a.ip()));
    if let Some(ip) = ip {
        if crate::scan::network::private(&ip.to_string()) { return err("intel-private", ip) }
        return Ok(("ip", ip.to_string()));
    }
    let host = host.split(':').next().unwrap_or("").trim_end_matches('.');
    let fine = host.len() < 254 && host.contains('.') && host.split('.').all(|p| !p.is_empty() && p.len() < 64 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) && !host.rsplit('.').next().unwrap_or("").bytes().all(|b| b.is_ascii_digit());
    if !fine { return err("intel-what", text.trim()) }
    if [".local", ".internal", ".lan", ".home", ".corp", ".localhost", ".home.arpa"].iter().any(|e| host.ends_with(e)) { return err("intel-private", host) }
    Ok(("domain", host.into()))
}

/// One service's answer: bad, noted (reported somewhere, may be harmless), known (known good),
/// clean, unknown, needs-key or failed; with counts and facts, and a page to read on.
pub fn ask(s: &Service, base: &str, kind: &str, value: &str, key: &str) -> Value {
    let row = |state: &str, more: Value| { let mut r = json!({ "service": s.id, "name": s.name, "state": state, "facts": [] }); for (k, v) in more.as_object().into_iter().flatten() { r[k] = v.clone() } r };
    if key.is_empty() && !s.free { return row("needs-key", json!({})) }
    let six = value.contains(':');
    let (path, page) = match (s.id, kind) {
        ("hashlookup", _) => (format!("/lookup/{}/{value}", match value.len() { 32 => "md5", 40 => "sha1", _ => "sha256" }), format!("https://hashlookup.circl.lu/lookup/{}/{value}", match value.len() { 32 => "md5", 40 => "sha1", _ => "sha256" })),
        ("internetdb", _) => (format!("/{value}"), format!("https://www.shodan.io/host/{value}")),
        ("otx", _) => { let k = match kind { "hash" => "file", "domain" => "domain", _ if six => "IPv6", _ => "IPv4" }; (format!("/api/v1/indicators/{k}/{value}/general"), format!("https://otx.alienvault.com/indicator/{}/{value}", if kind == "ip" { "ip" } else { k })) }
        (_, "hash") => (format!("/api/v3/files/{value}"), format!("https://www.virustotal.com/gui/file/{value}")),
        (_, "domain") => (format!("/api/v3/domains/{value}"), format!("https://www.virustotal.com/gui/domain/{value}")),
        _ => (format!("/api/v3/ip_addresses/{value}"), format!("https://www.virustotal.com/gui/ip-address/{value}")),
    };
    let heads: Vec<(&str, &str)> = [("accept", "application/json")].into_iter().chain((!key.is_empty()).then_some((s.key, key))).collect();
    let failed = |why: String| row("failed", json!({ "error": why }));
    let (status, body) = match service(&format!("{base}{path}"), &heads, None, 25, 16 << 20) { Ok(x) => x, Err(e) => return failed(e.code.to_string()) };
    match status {
        404 => return row("unknown", json!({ "link": page })),
        401 | 403 => return if key.is_empty() { row("needs-key", json!({})) } else { failed("refused".into()) },
        429 => return failed("busy".into()),
        200 => {}
        n => return failed(n.to_string()),
    }
    let Ok(v) = serde_json::from_slice::<Value>(&body) else { return failed("data".into()) };
    let text = |v: &Value| v.as_str().map(|t| crate::util::clip(t, 120));
    let list = |v: &Value, n: usize| v.as_array().into_iter().flatten().take(n).map(|x| x.as_str().map(String::from).unwrap_or_else(|| x.to_string())).collect::<Vec<_>>();
    match s.id {
        "hashlookup" => {
            let bad = !v["KnownMalicious"].is_null();
            let facts: Vec<String> = ["KnownMalicious", "FileName", "source"].iter().filter_map(|k| text(&v[*k])).collect();
            row(if bad { "bad" } else { "known" }, json!({ "facts": facts, "link": page }))
        }
        "internetdb" => {
            let (ports, holes, tags) = (list(&v["ports"], 30), list(&v["vulns"], 20), list(&v["tags"], 10));
            let bad = tags.iter().any(|t| ["malware", "c2", "compromised", "botnet"].contains(&t.as_str()));
            let facts: Vec<String> = [("ports", ports), ("vulns", holes), ("tags", tags), ("names", list(&v["hostnames"], 5))].into_iter().filter(|x| !x.1.is_empty()).map(|(k, l)| format!("{k}: {}", l.join(", "))).collect();
            row(if bad { "bad" } else { "noted" }, json!({ "facts": facts, "link": page, "about": "open" }))
        }
        "otx" => {
            let n = v["pulse_info"]["count"].as_u64().unwrap_or(0);
            let facts: Vec<String> = v["pulse_info"]["pulses"].as_array().into_iter().flatten().take(5).filter_map(|p| text(&p["name"])).collect();
            row(if n > 0 { "noted" } else { "clean" }, json!({ "facts": facts, "count": n, "link": page }))
        }
        _ => {
            let a = &v["data"]["attributes"];
            let x = |k: &str| a["last_analysis_stats"][k].as_u64().unwrap_or(0);
            let (bad, all) = (x("malicious"), x("malicious") + x("suspicious") + x("harmless") + x("undetected"));
            let facts: Vec<String> = [&a["meaningful_name"], &a["popular_threat_classification"]["suggested_threat_label"], &a["as_owner"], &a["registrar"]].into_iter().filter_map(text).collect();
            row(if bad > 0 { "bad" } else if x("suspicious") > 0 { "noted" } else { "clean" }, json!({ "facts": facts, "count": bad, "total": all, "link": page }))
        }
    }
}
/// Every service that knows this kind of thing, at the same time.
pub fn look_up(text: &str, wanted: &[String], key: impl Fn(&str) -> String) -> Result<Value> {
    let (kind, value) = read(text)?;
    let list: Vec<(&Service, String)> = SERVICES.iter().filter(|s| s.kinds.contains(&kind) && (wanted.is_empty() || wanted.iter().any(|w| w == s.id))).map(|s| (s, key(s.id))).collect();
    let rows: Vec<Value> = std::thread::scope(|t| list.iter().map(|(s, k)| t.spawn(|| ask(s, s.base, kind, &value, k))).collect::<Vec<_>>().into_iter().filter_map(|h| h.join().ok()).collect());
    Ok(json!({ "kind": kind, "value": value, "rows": rows }))
}
/// The hash of a file, made here; the file itself is never sent.
pub fn hash(file: &str) -> Result<String> {
    crate::scan::watch::hashes(std::path::Path::new(file), false).map(|mut h| h.swap_remove(0)).map_err(|e| Error::new("no-file", format!("{file}: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_may_be_asked() {
        assert_eq!(read(" hxxps://Evil[.]example/a?b ").unwrap(), ("domain", "evil.example".into()));
        assert_eq!(read("8.8.8.8").unwrap().0, "ip");
        assert_eq!(read("https://8.8.8.8:443/x").unwrap().1, "8.8.8.8");
        assert_eq!(read(&"A".repeat(32)).unwrap().0, "hash");
        for (t, code) in [("192.168.0.1", "intel-private"), ("127.0.0.1", "intel-private"), ("nas.local", "intel-private"), ("hello", "intel-what"), ("", "intel-what"), ("a b.c", "intel-what"), ("1.2.3", "intel-what")] { assert_eq!(read(t).unwrap_err().code, code, "{t}") }
    }
    #[test]
    fn the_answers_are_understood() {
        let s = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let base = format!("http://{}", s.server_addr());
        std::thread::spawn(move || for r in s.incoming_requests() {
            let key = r.headers().iter().any(|h| h.value.as_str() == "k1");
            let (code, body) = match r.url() {
                "/api/v3/domains/bad.example" if key => (200, r#"{"data":{"attributes":{"last_analysis_stats":{"malicious":7,"suspicious":1,"harmless":60,"undetected":20},"registrar":"R"}}}"#),
                "/api/v3/domains/bad.example" => (401, "{}"),
                "/api/v1/indicators/domain/bad.example/general" => (200, r#"{"pulse_info":{"count":2,"pulses":[{"name":"Campaign A"}]}}"#),
                "/198.51.100.7" => (200, r#"{"ports":[22,80],"vulns":["CVE-2021-1"],"tags":[],"hostnames":[]}"#),
                u if u.starts_with("/lookup/md5/a") => (200, r#"{"FileName":"notepad.exe","source":"NSRL"}"#),
                u if u.starts_with("/lookup/") => (404, "{}"),
                _ => (429, "{}"),
            };
            let _ = r.respond(tiny_http::Response::from_string(body).with_status_code(code));
        });
        let go = |id: &str, kind: &str, v: &str, key: &str| ask(SERVICES.iter().find(|s| s.id == id).unwrap(), &base, kind, v, key);
        let v = go("virustotal", "domain", "bad.example", "k1");
        assert!(v["state"] == "bad" && v["count"] == 7 && v["total"] == 88 && v["facts"][0] == "R", "{v}");
        assert_eq!(go("virustotal", "domain", "bad.example", "")["state"], "needs-key");
        assert_eq!(go("virustotal", "domain", "bad.example", "k2")["error"], "refused");
        assert_eq!(go("otx", "domain", "bad.example", "")["count"], 2);
        assert_eq!(go("otx", "ip", "198.51.100.7", "")["error"], "busy");
        assert_eq!(go("internetdb", "ip", "198.51.100.7", "")["facts"][0], "ports: 22, 80");
        assert_eq!(go("hashlookup", "hash", &"a".repeat(32), "")["state"], "known");
        assert_eq!(go("hashlookup", "hash", &"b".repeat(64), "")["state"], "unknown");
    }
}
